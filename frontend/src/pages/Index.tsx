import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Navigation } from "@/components/Navigation";
import { MAIN_CONTENT_ID } from "@/components/SkipLink";
import { Footer } from "@/components/Footer";
import { SupportApmc } from "@/components/SupportApmc";
import { ReviewQueueNextStep } from "@/components/ReviewQueueNextStep";
import { Search, BookOpen, Users, Database, Plus } from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { isEditorUser } from "@/lib/editorRole";
import { useSiteInfo } from "@/hooks/useSiteInfo";
import { regionCoveredLabel, resolveSiteBrand } from "@/services/site";
import { getRegions } from "@/services/regions";
import { getPostOfficeCount } from "@/services/postOffices";
import { getMarkingCount } from "@/services/markings";
import { useMarkingYearRange } from "@/hooks/useMarkingYearRange";

type FAQItem = {
  id: string;
  question: string;
  answer: string;
};

function getSafeApiBaseUrl(): string {
  const raw =
    String(import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE_URL || "/api/v2")
      .trim()
      .replace(/\/+$/, "");

  // Relative API paths are always safe on the current origin/protocol.
  if (!/^https?:\/\//i.test(raw)) return raw || "/api/v2";

  try {
    const parsed = new URL(raw);
    // Avoid mixed content when site is loaded over HTTPS.
    if (window.location.protocol === "https:" && parsed.protocol === "http:") {
      // Same-host: keep path but use relative URL (best behind reverse proxy).
      if (parsed.host === window.location.host) {
        return parsed.pathname.replace(/\/+$/, "") || "/api/v2";
      }
      // Different host: attempt protocol upgrade.
      parsed.protocol = "https:";
      return parsed.toString().replace(/\/+$/, "");
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return "/api/v2";
  }
}

function getFaqApiCandidates(): string[] {
  const candidates: string[] = [];
  candidates.push("/api/v2/faq-entries/");
  const safeBase = getSafeApiBaseUrl();
  if (safeBase) {
    candidates.push(`${safeBase}/faq-entries/`);
  }
  return candidates.filter((url, idx) => candidates.indexOf(url) === idx);
}

const Index = () => {
  const navigate = useNavigate();
  const user = useAuth();
  const brand = resolveSiteBrand(useSiteInfo());
  const [faqs, setFaqs] = useState<FAQItem[]>([]);
  const [isLoadingFaqs, setIsLoadingFaqs] = useState(false);

  useEffect(() => {
    const fetchFaqs = async () => {
      setIsLoadingFaqs(true);
      try {
        for (const endpoint of getFaqApiCandidates()) {
          const response = await fetch(endpoint);
          if (!response.ok) continue;
          const data = (await response.json()) as { results?: unknown[] } | unknown[];
          const rawItems = Array.isArray(data) ? data : data.results || [];
          const items: FAQItem[] = rawItems
            .map((raw, index: number) => {
              if (!raw || typeof raw !== "object") return null;
              const item = raw as Record<string, unknown>;
              const question = item.question ?? "";
              const answer = item.answer ?? "";
              if (!question || !answer) return null;
              return {
                id: String(item.faqEntryId ?? item.faq_entry_id ?? item.id ?? index),
                question,
                answer,
              };
            })
            .filter(Boolean) as FAQItem[];
          if (items.length > 0) {
            setFaqs(items);
            break;
          }
        }
      } catch {
        // If FAQ API fails, leave FAQs empty so the section stays hidden
      } finally {
        setIsLoadingFaqs(false);
      }
    };

    void fetchFaqs();
  }, []);

  const [stats, setStats] = useState<{
    markings: number | null;
    towns: number | null;
    states: number | null;
  }>({
    markings: null,
    towns: null,
    states: null,
  });

  const { earliestYear, latestYear } = useMarkingYearRange();
  const primaryTiersKey = brand.primaryRegionTiers.join(",");

  useEffect(() => {
    let cancelled = false;

    const loadStats = async () => {
      const primaryTiers = primaryTiersKey ? primaryTiersKey.split(",") : undefined;
      const [markingsResult, officesResult, regionsResult] =
        await Promise.allSettled([
          getMarkingCount(),
          getPostOfficeCount(),
          getRegions(false, primaryTiers),
        ]);

      if (cancelled) return;

      const markings =
        markingsResult.status === "fulfilled" ? markingsResult.value : null;
      const offices =
        officesResult.status === "fulfilled" ? officesResult.value : null;
      const regions =
        regionsResult.status === "fulfilled" ? regionsResult.value : [];

      setStats({
        markings: typeof markings === "number" ? markings : null,
        towns: typeof offices === "number" ? offices : null,
        states: Array.isArray(regions) ? regions.length : null,
      });
    };

    loadStats();

    return () => {
      cancelled = true;
    };
  }, [primaryTiersKey]);

  const markingsStatDisplay =
    stats.markings != null ? stats.markings.toLocaleString() : "-";
  const historicalRangeDisplay = `${earliestYear}-${latestYear}`;

  const handleContributeClick = () => {
    if (user) {
      navigate('/contribute', { state: { from: '/' } });
    } else {
      // T142: say where the person was heading, so sign-in takes them there.
      navigate('/auth', { state: { from: '/contribute' } });
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <Navigation />

      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="flex-1 focus:outline-none">
      {/* Hero Section */}
      <section className="relative bg-gradient-to-br from-background to-secondary overflow-hidden">
        {brand.heroImageUrl && (
          /*
            Show the full hero image below lg (object-contain object-top) so
            top-edge markings are not cropped off. At lg and up, object-cover
            with object-top keeps top-edge markings visible and trims the
            bottom instead. The 20% fade is unchanged.
          */
          <div className="absolute inset-0 opacity-20">
            <img
              src={brand.heroImageUrl}
              alt=""
              className="w-full h-full object-contain object-top lg:object-cover"
            />
          </div>
        )}
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 md:py-32">
          <div className="max-w-3xl">
            <h1 className="font-heading text-4xl md:text-6xl font-bold text-foreground mb-6 leading-tight">
              {brand.appLongName}
            </h1>
            <p className="text-lg md:text-xl text-muted-foreground mb-8 leading-relaxed">
              {brand.homeSubtitle}
            </p>
            {/* T141: a signed-in person gets a next step here, as real links. */}
            {user && (
              <div className="flex flex-col sm:flex-row gap-4">
                <Button asChild size="lg" className="shadow-archival-md">
                  <Link to="/contribute" state={{ from: "/" }}>
                    <Plus className="mr-2 h-5 w-5" />
                    Contribute a marking
                  </Link>
                </Button>
                <Button
                  asChild
                  size="lg"
                  variant="outline"
                  className="border-primary text-primary hover:bg-primary/5"
                >
                  <Link to="/search">
                    <Search className="mr-2 h-5 w-5" />
                    Browse Catalog
                  </Link>
                </Button>
              </div>
            )}
            {user && isEditorUser(user) && <ReviewQueueNextStep userId={user.id} />}
            {!user && (
              <div className="flex flex-col sm:flex-row gap-4">
                <Button
                  size="lg"
                  className="bg-primary text-primary-foreground hover:bg-primary/90 shadow-archival-md"
                  onClick={() => navigate('/search')}
                >
                  <Search className="mr-2 h-5 w-5" />
                  Browse Catalog
                </Button>
                <Button
                  size="lg"
                  variant="outline"
                  className="border-primary text-primary hover:bg-primary/5"
                  onClick={handleContributeClick}
                >
                  <Users className="mr-2 h-5 w-5" />
                  Contribute
                </Button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Statistics */}
      <section className="py-12 bg-card border-y border-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-8">
            <div className="text-center">
              <div className="text-3xl md:text-4xl font-heading font-bold text-primary mb-2">
                {markingsStatDisplay}
              </div>
              <div className="text-sm text-muted-foreground">Markings Cataloged</div>
            </div>
            <div className="text-center">
              <div className="text-3xl md:text-4xl font-heading font-bold text-primary mb-2">
                {stats.towns != null ? stats.towns.toLocaleString() : "-"}
              </div>
              <div className="text-sm text-muted-foreground">Towns Documented</div>
            </div>
            <div className="text-center">
              <div className="text-3xl md:text-4xl font-heading font-bold text-primary mb-2">
                {stats.states != null ? stats.states.toLocaleString() : "-"}
              </div>
              <div className="text-sm text-muted-foreground">{regionCoveredLabel(brand)}</div>
            </div>
            <div className="text-center">
              <div className="text-3xl md:text-4xl font-heading font-bold text-primary mb-2">
                {historicalRangeDisplay}
              </div>
              <div className="text-sm text-muted-foreground">Historical Range</div>
            </div>
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="py-16 md:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-12">
            <h2 className="font-heading text-3xl md:text-4xl font-bold text-foreground mb-4">
              Explore Historical Postal History
            </h2>
            <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
              {brand.aboutSummary}
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-8">
            <Card className="border-border shadow-archival-md hover:shadow-archival-lg transition-shadow">
              <CardContent className="pt-6">
                <div className="w-12 h-12 bg-primary/10 rounded-lg flex items-center justify-center mb-4">
                  <Search className="h-6 w-6 text-primary" />
                </div>
                <h3 className="font-heading text-xl font-semibold mb-2">Advanced Search</h3>
                <p className="text-muted-foreground text-sm leading-relaxed">
                  Filter by {brand.regionLabel.toLowerCase()}, town, date range, marking type, color, and more. View results in list or gallery format.
                </p>
              </CardContent>
            </Card>

            <Card className="border-border shadow-archival-md hover:shadow-archival-lg transition-shadow">
              <CardContent className="pt-6">
                <div className="w-12 h-12 bg-primary/10 rounded-lg flex items-center justify-center mb-4">
                  <Database className="h-6 w-6 text-primary" />
                </div>
                <h3 className="font-heading text-xl font-semibold mb-2">Detailed Records</h3>
                <p className="text-muted-foreground text-sm leading-relaxed">
                  Each entry includes high-resolution images, metadata, references, valuations, and publication citations.
                </p>
              </CardContent>
            </Card>

            <Card className="border-border shadow-archival-md hover:shadow-archival-lg transition-shadow">
              <CardContent className="pt-6">
                <div className="w-12 h-12 bg-primary/10 rounded-lg flex items-center justify-center mb-4">
                  <BookOpen className="h-6 w-6 text-primary" />
                </div>
                <h3 className="font-heading text-xl font-semibold mb-2">Open Access</h3>
                <p className="text-muted-foreground text-sm leading-relaxed">
                  {brand.rightsStatement}
                </p>
              </CardContent>
            </Card>
          </div>
        </div>
      </section>

      <SupportApmc />

      {!user && (
        <section className="py-16 bg-gradient-to-br from-primary/5 to-accent/5">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
            <h2 className="font-heading text-3xl md:text-4xl font-bold text-foreground mb-4">
              Help Preserve Postal History
            </h2>
            <p className="text-lg text-muted-foreground mb-8">
              Join our community of contributors and help document postal history. Your submissions help researchers and collectors worldwide.
            </p>
            <Button
              size="lg"
              className="bg-primary text-primary-foreground hover:bg-primary/90"
              onClick={handleContributeClick}
            >
              Start Contributing
            </Button>
          </div>
        </section>
      )}

      {faqs.length > 0 && (
        <section id="faq" className="py-16 md:py-24 scroll-mt-20">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="text-center mb-12">
              <h2 className="font-heading text-3xl md:text-4xl font-semibold text-foreground mb-4">
                Frequently Asked Questions
              </h2>
              <p className="text-lg text-foreground">
                Learn more about the {brand.appLongName}
              </p>
            </div>

            <Accordion type="single" collapsible className="space-y-4">
              {faqs.map((faq) => (
                <AccordionItem
                  key={faq.id}
                  value={faq.id}
                  className="border border-border rounded-lg px-6 bg-card"
                >
                  <AccordionTrigger className="text-left font-semibold">
                    {faq.question}
                  </AccordionTrigger>
                  <AccordionContent className="text-foreground leading-relaxed whitespace-pre-line">
                    {faq.answer}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </section>
      )}
      </main>

      <Footer />
    </div>
  );
};

export default Index;
