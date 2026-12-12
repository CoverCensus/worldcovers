###################################################################################################
## WoCo Commons - Signals
## User activation: send email when admin sets user Active (True)
## Marking date-range cache: keep Marking.earliest_seen/latest_seen fresh (issue #59)
###################################################################################################
import logging

from django.conf import settings
from django.utils.html import escape
from django.contrib.auth import get_user_model
from django.core.mail import send_mail
from django.db import transaction
from django.db.models.signals import post_delete, post_save, pre_save
from django.dispatch import receiver

from common.date_range import (
    markings_affected_by_date_seen,
    recompute_suppressed,
    refresh_marking_date_ranges,
)
from common.models import CoverMarking, CoverRecycleBin, DateSeen


User = get_user_model()
logger = logging.getLogger(__name__)


def _mail_backend_configured():
    """True if real SMTP (or similar) is likely usable; False for console / missing host."""
    backend = getattr(settings, "EMAIL_BACKEND", "")
    if "console" in backend or "dummy" in backend or "locmem" in backend:
        return False
    if not getattr(settings, "EMAIL_HOST", None):
        return False
    return True


@receiver(pre_save, sender=User)
def stash_activation_email_state(sender, instance, **kwargs):
    """Remember whether an inactive legacy user is transitioning to active."""
    instance._pending_activation_email = None
    if kwargs.get("raw"):
        return
    if getattr(instance, "is_superuser", False) or not instance.pk:
        return
    from common.account_access import has_legacy_access
    if not has_legacy_access(instance):
        return

    try:
        previous = sender.objects.get(pk=instance.pk)
    except sender.DoesNotExist:
        return

    email = (instance.email or "").strip()
    if not previous.is_active and instance.is_active and email:
        instance._pending_activation_email = (email, instance.has_usable_password())


@receiver(post_save, sender=User)
def send_activation_email_when_user_activated(sender, instance, **kwargs):
    """Send activation notice only after the User save commits."""
    if kwargs.get("raw"):
        return
    pending = getattr(instance, "_pending_activation_email", None)
    instance._pending_activation_email = None
    if not pending:
        return
    email, password_ready = pending
    transaction.on_commit(
        lambda: _send_activation_email(email, password_ready=password_ready)
    )


def _send_activation_email(to_email: str, *, password_ready: bool = True) -> None:
    """Tell a legacy account holder how to use the newly enabled account."""
    login_url = f"{settings.FRONTEND_BASE_URL}/auth"
    site_name = settings.SITE_NAME
    site_name_html = escape(site_name)
    next_step = ("You can now sign in here:" if password_ready else
                 "Set a password before signing in. Choose Forgot password on this page:")
    message = "\n".join([
        f"Your {site_name} account has been activated.", "", next_step, login_url, "",
        "If you did not expect this change, please contact the site Administrator.",
    ])
    html_message = f"""
        <p>Your <strong>{site_name_html}</strong> account has been activated.</p>
        <p>{escape(next_step)}</p>
        <p><a href="{escape(login_url)}">Open {site_name_html}</a></p>
        <p>If you did not expect this change, please contact the site Administrator.</p>
        """
    if not _mail_backend_configured():
        logger.info("Activation email skipped: email backend is not configured.")
        return
    try:
        send_mail(
            f"Your {site_name} Account Is Now Active", message,
            getattr(settings, "DEFAULT_FROM_EMAIL", None) or "no-reply@worldcovers.org",
            [to_email], fail_silently=False, html_message=html_message,
        )
    except Exception:
        # Mail failure must not undo an Administrator's activation decision.
        logger.error("Activation email could not be sent.")


###################################################################################################
## Marking date-range cache maintenance (issue #59)
##
## Marking.earliest_seen / latest_seen (+granularities) are a derived cache
## over DateSeen + CoverMarking. These receivers cover every ORM write path --
## API viewsets, admin (incl. inlines and bulk delete), submission apply,
## import-export per-row saves, and cascades (a post_delete receiver disables
## fast-delete, so queryset.delete() fires per instance). Bulk paths that skip
## the ORM (bulk_create) wrap themselves in suppress_date_range_recompute()
## and run an explicit recompute afterward.
###################################################################################################


@receiver(pre_save, sender=DateSeen, dispatch_uid="date_range_dateseen_pre_save")
def stash_previous_date_seen_subject(sender, instance, **kwargs):
    """Remember the OLD subject so moving a date to another marking/cover
    also refreshes the marking it was moved away from."""
    if kwargs.get("raw") or recompute_suppressed() or instance.pk is None:
        return
    prev = sender.objects.filter(pk=instance.pk).values_list(
        "subject_type", "subject_id"
    ).first()
    instance._previous_subject = prev


@receiver(post_save, sender=DateSeen, dispatch_uid="date_range_dateseen_post_save")
def refresh_date_range_on_date_seen_save(sender, instance, **kwargs):
    if kwargs.get("raw") or recompute_suppressed():
        return
    affected = markings_affected_by_date_seen(instance.subject_type, instance.subject_id)
    prev = getattr(instance, "_previous_subject", None)
    if prev is not None:
        affected |= markings_affected_by_date_seen(*prev)
    refresh_marking_date_ranges(affected)


@receiver(post_delete, sender=DateSeen, dispatch_uid="date_range_dateseen_post_delete")
def refresh_date_range_on_date_seen_delete(sender, instance, **kwargs):
    if recompute_suppressed():
        return
    refresh_marking_date_ranges(
        markings_affected_by_date_seen(instance.subject_type, instance.subject_id)
    )


@receiver(pre_save, sender=CoverMarking, dispatch_uid="date_range_covermarking_pre_save")
def stash_previous_cover_marking_link(sender, instance, **kwargs):
    if kwargs.get("raw") or recompute_suppressed() or instance.pk is None:
        return
    prev = sender.objects.filter(pk=instance.pk).values_list("marking_id", flat=True).first()
    instance._previous_marking_id = prev


@receiver(post_save, sender=CoverMarking, dispatch_uid="date_range_covermarking_post_save")
def refresh_date_range_on_cover_marking_save(sender, instance, **kwargs):
    if kwargs.get("raw") or recompute_suppressed():
        return
    affected = {instance.marking_id}
    prev = getattr(instance, "_previous_marking_id", None)
    if prev is not None:
        affected.add(prev)
    refresh_marking_date_ranges(affected)


@receiver(post_delete, sender=CoverMarking, dispatch_uid="date_range_covermarking_post_delete")
def refresh_date_range_on_cover_marking_delete(sender, instance, **kwargs):
    if recompute_suppressed():
        return
    refresh_marking_date_ranges({instance.marking_id})


@receiver(post_save, sender=CoverRecycleBin, dispatch_uid="date_range_coverbin_post_save")
def refresh_date_range_on_cover_bin_save(sender, instance, **kwargs):
    if kwargs.get("raw") or recompute_suppressed():
        return
    refresh_marking_date_ranges(
        markings_affected_by_date_seen("COVER", instance.cover_id)
    )


@receiver(post_delete, sender=CoverRecycleBin, dispatch_uid="date_range_coverbin_post_delete")
def refresh_date_range_on_cover_bin_delete(sender, instance, **kwargs):
    if recompute_suppressed():
        return
    refresh_marking_date_ranges(
        markings_affected_by_date_seen("COVER", instance.cover_id)
    )

###################################################################################################
