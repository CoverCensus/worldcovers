# Generated for Citation.catalog_number support.

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("common", "0027_alter_region_region_tier"),
    ]

    operations = [
        migrations.RemoveConstraint(
            model_name="citation",
            name="citation_reference_subject_detail_unique",
        ),
        migrations.AddField(
            model_name="citation",
            name="catalog_number",
            field=models.CharField(
                blank=True,
                default="",
                help_text="Catalog entry number within the reference work (e.g. AB35, RU 1)",
                max_length=100,
            ),
        ),
        migrations.AlterField(
            model_name="citation",
            name="citation_detail",
            field=models.CharField(
                blank=True,
                default="",
                help_text="Page, section, or URL within the reference work",
                max_length=500,
            ),
        ),
        migrations.AddConstraint(
            model_name="citation",
            constraint=models.UniqueConstraint(
                fields=(
                    "reference_work",
                    "subject_type",
                    "subject_id",
                    "catalog_number",
                    "citation_detail",
                ),
                name="citation_reference_subject_detail_unique",
            ),
        ),
    ]
