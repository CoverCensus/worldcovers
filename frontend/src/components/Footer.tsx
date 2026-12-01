import { Link } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useSiteInfo } from "@/hooks/useSiteInfo";
import { Badge } from "@/components/ui/badge";
import { ExternalLink } from "@/components/ExternalLink";
import { resolveSiteBrand } from "@/services/site";

export const Footer = () => {
  const user = useAuth();
  // T84: mark the test site on every page so nobody mistakes it for production.
  const site = useSiteInfo();
  const brand = resolveSiteBrand(site);
  return (
    <footer className="bg-footer text-footer-foreground border-t border-footer-border mt-auto">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          <div>
            <h3 className="font-heading text-lg font-semibold mb-3">About {brand.appName}</h3>
            <p className="text-sm text-footer-muted leading-relaxed">
              {brand.aboutSummary}
            </p>
          </div>
          <div>
            <h3 className="font-heading text-lg font-semibold mb-3">Quick links</h3>
            <ul className="space-y-2 text-sm text-footer-muted">
              <li>
                <Link to="/" className="hover:text-footer-foreground transition-colors">
                  Home
                </Link>
              </li>
              <li>
                <Link to="/search" className="hover:text-footer-foreground transition-colors">
                  Catalog
                </Link>
              </li>
              <li>
                <Link to="/about" className="hover:text-footer-foreground transition-colors">
                  About
                </Link>
              </li>
              <li>
                <Link to="/acknowledgements" className="hover:text-footer-foreground transition-colors">
                  Acknowledgements
                </Link>
              </li>
              {brand.donateUrl && (
                <li>
                  <ExternalLink href={brand.donateUrl} className="hover:text-footer-foreground transition-colors">
                    Donate
                  </ExternalLink>
                </li>
              )}
              {user && (
                <li>
                  <Link to="/contribute" className="hover:text-footer-foreground transition-colors">
                    Contribute
                  </Link>
                </li>
              )}
            </ul>
          </div>
          <div>
            <h3 className="font-heading text-lg font-semibold mb-3">Contact</h3>
            <p className="text-sm text-footer-muted leading-relaxed">
              Questions or feedback?<br />
              <a href={`mailto:${brand.contactEmail}`} className="text-footer-link hover:underline">
                {brand.contactEmail}
              </a>
            </p>
          </div>
        </div>
        <div className="mt-8 pt-6 border-t border-footer-border text-center text-sm text-footer-muted">
          &copy; {new Date().getFullYear()} {brand.appName}. {brand.rightsStatement}{" "}
          <Link to="/help/rights-and-attribution" className="underline hover:text-footer-foreground transition-colors">
            Rights and attribution
          </Link>
        </div>
        <div className="pt-2 flex items-center justify-center gap-2 text-center text-xs text-footer-muted/60">
          <span>v{__APP_VERSION__}</span>
          {site && !site.isProduction && (
            <Badge variant="outline" className="uppercase tracking-wide border-footer-border text-footer-muted">
              Test site
            </Badge>
          )}
        </div>
      </div>
    </footer>
  );
};
