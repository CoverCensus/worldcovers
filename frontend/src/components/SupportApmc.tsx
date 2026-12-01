import { Button } from "@/components/ui/button";
import { ExternalLink } from "@/components/ExternalLink";
import { useSiteInfo } from "@/hooks/useSiteInfo";
import { resolveSiteBrand } from "@/services/site";

// Trello T99, T125: the sponsor Support block, shown on the home and About pages
// whenever the active site pack defines donate_url. Hidden when donate_url is null.
export const SupportApmc = () => {
  const brand = resolveSiteBrand(useSiteInfo());
  if (!brand.donateUrl) return null;

  return (
    <section aria-labelledby="support-apmc-heading" className="py-16 bg-card border-y border-border">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
        <h2
          id="support-apmc-heading"
          className="font-heading text-3xl md:text-4xl font-bold text-foreground mb-4"
        >
          Support the {brand.appName}
        </h2>
        <p className="text-lg text-muted-foreground mb-8">
          The {brand.appLongName} is free to use and kept up by volunteers. Your gift to the{" "}
          {brand.orgName} helps keep the catalog online, growing, and open to everyone.
        </p>
        <Button asChild size="lg">
          <ExternalLink href={brand.donateUrl}>Donate via PayPal</ExternalLink>
        </Button>
        <p className="text-sm text-muted-foreground mt-4">
          Donations go to the{" "}
          {brand.orgUrl ? (
            <ExternalLink href={brand.orgUrl} className="text-primary hover:underline">
              {brand.orgName}
            </ExternalLink>
          ) : (
            brand.orgName
          )}
          , the nonprofit that sponsors the {brand.appName}, through PayPal.
        </p>
      </div>
    </section>
  );
};
