import { Component, type ErrorInfo, type ReactNode } from "react";
// Safe here although the boundary wraps the whole app: the button is markup
// and class names only, and reads no context or provider.
import { Button } from "@/components/ui/button";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("ErrorBoundary caught:", error, info);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-background">
        <div className="max-w-md w-full rounded-lg border border-border bg-card p-6 shadow-sm">
          <h1 className="text-lg font-semibold text-foreground mb-2">
            Something went wrong
          </h1>
          {/* The error's own text is the browser's or a library's, not a sentence
              for the reader, so it goes to the console only (Trello T139). */}
          <p className="text-sm text-muted-foreground mb-4">
            This page could not be shown. Try again, or reload the page.
          </p>
          {/* A page that breaks every time it is drawn comes straight back
              after "Try again", so reloading is offered beside it. */}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => this.setState({ error: null })}>Try again</Button>
            <Button variant="outline" onClick={() => window.location.reload()}>
              Reload the page
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
