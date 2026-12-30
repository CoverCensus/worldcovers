/**
 * State editors roster, visible to editors and administrators only
 * (issues.md 177, Trello T46). Ian, 2026-09-23: "a listing of the editors
 * that is viewable only by the editors."
 *
 * Rows come straight from the server's current Collection assignments, so the
 * list is always up to date and can never show a proposed appointment.
 * Contact details stay out of this page and its API response.
 */
import { useEffect, useState } from "react";
import { LoadFailed } from "@/components/LoadFailed";
import { Navigation } from "@/components/Navigation";
import { MAIN_CONTENT_ID } from "@/components/SkipLink";
import { EditorNavigation } from "@/components/EditorNavigation";
import { Footer } from "@/components/Footer";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { useSiteInfo } from "@/hooks/useSiteInfo";
import { pluralizeLabel, resolveSiteBrand } from "@/services/site";
import { getEditorRoster, type RosterState } from "@/services/editorRoster";

export default function EditorRoster() {
  const brand = resolveSiteBrand(useSiteInfo());
  const editorPlural = pluralizeLabel(brand.editorLabel);
  const regionLower = brand.regionLabel.toLowerCase();
  const [states, setStates] = useState<RosterState[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    getEditorRoster()
      .then((rows) => {
        if (!cancelled) setStates(rows);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
        setError(
          typeof detail === "string"
            ? detail
            : err instanceof Error
              ? err.message
              : "Could not load the editor roster.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  return (
    <div className="min-h-screen flex flex-col">
      <Navigation />
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="flex-1 bg-background focus:outline-none">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <h1 className="font-heading text-3xl md:text-4xl font-bold text-foreground mb-2">
            {editorPlural}
          </h1>
          <p className="text-muted-foreground mb-6">
            Current Editor assignments for each {regionLower}. Visible to Editors and
            Administrators only.
          </p>

          <div className="mb-6">
            <EditorNavigation active="editors" />
          </div>

          {error && (
            <LoadFailed
              compact
              className="mb-6"
              message={error}
              onRetry={() => setReloadKey((key) => key + 1)}
            />
          )}
          {!error && states === null && (
            <div className="flex items-center gap-2 text-muted-foreground">
              <Spinner /> Loading...
            </div>
          )}
          {!error && states !== null && states.length === 0 && (
            <p className="text-muted-foreground">
              No {editorPlural.toLowerCase()} are assigned yet.
            </p>
          )}

          {states && states.length > 0 && (
            <div className="space-y-4">
              {states.map((state) => (
                <Card key={state.abbrev} className="shadow-archival-md">
                  <CardHeader>
                    <CardTitle className="font-heading text-lg">
                      {state.name} <span className="text-muted-foreground font-normal">({state.abbrev})</span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="divide-y divide-border">
                      {state.editors.map((editor) => (
                        <li
                          key={`${state.abbrev}-${editor.displayName}`}
                          className="py-2"
                        >
                          <span className="text-foreground">{editor.displayName}</span>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
