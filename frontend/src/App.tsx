import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AccountCacheGuard } from "@/components/AccountCacheGuard";
import {
  createBrowserRouter,
  Navigate,
  Route,
  RouterProvider,
  Routes,
  useLocation,
  useParams,
} from "react-router-dom";
import { lazy, Suspense } from "react";
import { ScrollToTop } from "@/components/ScrollToTop";
import { SkipLink } from "@/components/SkipLink";
import { RouteTitle } from "@/components/PageTitle";
import { RequireAuth } from "@/components/RequireAuth";
import { Spinner } from "@/components/ui/spinner";
import Index from "./pages/Index";
import Search from "./pages/Search";
import SubmissionDetail from "./pages/SubmissionDetail";
import Contribute from "./pages/Contribute";
import Auth from "./pages/Auth";
import ResetPassword from "./pages/ResetPassword";
import VerifyEmail from "./pages/VerifyEmail";
import Help from "./pages/Help";
import About from "./pages/About";
import Collections from "./pages/Collections";
import EditorRoster from "./pages/EditorRoster";
import { RequireEditor } from "@/components/RequireEditor";
import NotFound from "./pages/NotFound";

// Lazy-loaded routes: heavier pages that are not on the common
// landing path. EntryDetail is reused across /record/:id, /covers/:coverId,
// and /record/:id/cover/:coverId -- React.lazy caches the chunk after the
// first load so the second hit is free.
const CoverEdit = lazy(() => import("./pages/CoverEdit"));
const EntryDetail = lazy(() => import("./pages/EntryDetail"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const PostOfficeDetail = lazy(() => import("./pages/PostOfficeDetail"));
const ReferenceWorks = lazy(() => import("./pages/ReferenceWorks"));

const queryClient = new QueryClient();
// Redirects the pre-rename Submission URL to the current one.
// Example: /contribution/42?tab=review -> /submission/42?tab=review
// Decision: keep this route until no stored link (email, Trello card,
// bookmark) can still point at /contribution/:id.
function LegacySubmissionRedirect() {
  const { id } = useParams();
  const location = useLocation();
  return <Navigate to={`/submission/${id}${location.search}${location.hash}`} replace />;
}

// The skip link comes first so it is the first Tab stop on every page (WCAG 2.4.1).
const AppRoutes = () => (
      <>
        <SkipLink />
        {/* T133: one browser tab title per page (WCAG 2.4.2); the table is lib/pageTitle.ts. */}
        <RouteTitle />
        <ScrollToTop>
          <Suspense fallback={<Spinner fullScreen />}>
          <Routes>
            <Route path="/" element={<Index />} />
            <Route path="/search" element={<Search />} />
            <Route path="/record/:id" element={<EntryDetail />} />
            <Route path="/covers/:coverId" element={<EntryDetail />} />
            <Route
              path="/record/:id/cover/new"
              element={(
                <RequireAuth>
                  <CoverEdit />
                </RequireAuth>
              )}
            />
            <Route path="/record/:id/cover/:coverId" element={<EntryDetail />} />
            <Route
              path="/record/:id/cover/:coverId/edit"
              element={(
                <RequireAuth>
                  <CoverEdit />
                </RequireAuth>
              )}
            />
            {/* Legacy path: links sent before the rename used /contribution/:id. */}
            <Route path="/contribution/:id" element={<LegacySubmissionRedirect />} />
            <Route
              path="/submission/:id"
              element={(
                <RequireAuth>
                  <SubmissionDetail />
                </RequireAuth>
              )}
            />
            <Route
              path="/contribute"
              element={(
                <RequireAuth>
                  <Contribute />
                </RequireAuth>
              )}
            />
            <Route
              path="/edit/:id"
              element={(
                <RequireAuth>
                  <Contribute />
                </RequireAuth>
              )}
            />
            <Route
              path="/dashboard"
              element={(
                <RequireAuth>
                  <Dashboard />
                </RequireAuth>
              )}
            />
            <Route path="/auth" element={<Auth />} />
            <Route path="/verify-email" element={<VerifyEmail />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route
              path="/editors"
              element={
                <RequireEditor>
                  <EditorRoster />
                </RequireEditor>
              }
            />
            <Route
              path="/reference-works"
              element={
                <RequireEditor>
                  <ReferenceWorks />
                </RequireEditor>
              }
            />
            <Route path="/about" element={<About />} />
            <Route path="/help" element={<Help />} />
            <Route path="/help/:docSlug" element={<Help />} />
            <Route path="/acknowledgements" element={<Help singleDocSlug="acknowledgements" />} />
            <Route
              path="/admin/collections"
              element={(
                <RequireAuth role="administrator">
                  <Collections />
                </RequireAuth>
              )}
            />
            <Route path="/post-office/:id" element={<PostOfficeDetail />} />
            {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
            <Route path="*" element={<NotFound />} />
          </Routes>
          </Suspense>
        </ScrollToTop>
      </>
);

// The pages stay one <Routes> tree, mounted under a single splat route of a
// data router. Only a data router supports useBlocker, which the Contribute
// form uses to warn before unsaved input is lost. This is React Router's
// documented incremental step from <BrowserRouter>:
// https://reactrouter.com/6.30.1/upgrading/v6-data
const router = createBrowserRouter([{ path: "*", element: <AppRoutes /> }]);

const App = () => (
  <QueryClientProvider client={queryClient}>
    <AccountCacheGuard />
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <RouterProvider router={router} />
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
