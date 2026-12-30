import { NavLink } from "@/components/NavLink";
import { ExternalLink } from "@/components/ExternalLink";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Menu, X, LogOut, KeyRound, ChevronDown, LayoutDashboard, Settings } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { signOut } from "@/lib/auth";
import { isEmailedLinkPath, isSignInPath } from "@/lib/authRedirect";
import { AFTER_EMAIL_STATE } from "@/lib/returnPath";
import { capitalizeFirst } from "@/lib/utils";
import { ChangePasswordForm } from "@/components/ChangePasswordForm";
import { useSiteInfo } from "@/hooks/useSiteInfo";
import { resolveSiteBrand } from "@/services/site";

export const Navigation = () => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuButtonRef = useRef<HTMLButtonElement>(null);
  // T133: Escape closes the narrow-window menu and hands focus back to its button, as it does
  // for every other pop-up on the site (audit finding S4).
  useEffect(() => {
    if (!mobileMenuOpen) return undefined;
    const closeOnEscape = (event: KeyboardEvent) => {
      // defaultPrevented: Escape already closed something on top (a list, a pop-up).
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setMobileMenuOpen(false);
      mobileMenuButtonRef.current?.focus();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [mobileMenuOpen]);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const user = useAuth();
  const brand = resolveSiteBrand(useSiteInfo());
  const navigate = useNavigate();
  // T108: on the home page the seal is large and hangs below the bar over the hero;
  // on inner pages it stays inside the bar so it never covers page content.
  const location = useLocation();
  // Contribute, clicked on the entry page itself, must do nothing. That page starts again
  // from blank when it is navigated to with a different `location.state` (the Dashboard opens
  // it with one, a plain link carries none), so the click would wipe a half-filled page.
  const stayOnEntryPage = (event: MouseEvent<HTMLAnchorElement>) => {
    if (location.pathname === "/contribute") event.preventDefault();
  };
  const isHome = location.pathname === "/";
  // T142: Login returns the person to the page they pressed it on. A sign-in
  // page is never that page. From a page an emailed link opened, Login says
  // so, as that page's own Sign in link does; from the sign-in page it hands on
  // whatever that page was given.
  const loginState: unknown = isEmailedLinkPath(location.pathname)
    ? AFTER_EMAIL_STATE
    : isSignInPath(location.pathname)
      ? location.state
      : { from: location };
  const { toast } = useToast();

  const hasEditorAccess =
    user?.role === "editor" || user?.role === "administrator" || user?.is_superuser;
  const dashboardLabel = hasEditorAccess ? "Dashboard" : "My Submissions";
  const dashboardTabState = hasEditorAccess ? { tab: "editor" as const } : { tab: "submissions" as const };

  const handleLogout = async () => {
    try {
      await signOut();

      toast({
        title: "Signed out",
        description: "You have been successfully signed out.",
      });

      navigate("/");
      setMobileMenuOpen(false);
    } catch (error: unknown) {
      toast({
        title: "Error signing out",
        description: error instanceof Error ? error.message : "Could not sign out",
        variant: "destructive",
      });
    }
  };

  const handleSignOutAndSignIn = async () => {
    setChangePasswordOpen(false);
    try {
      await signOut();
      toast({
        title: "Signed out",
        description: "Please sign in again with your correct account.",
      });
      navigate("/auth");
      setMobileMenuOpen(false);
    } catch (error: unknown) {
      toast({
        title: "Error signing out",
        description: error instanceof Error ? error.message : "Could not sign out",
        variant: "destructive",
      });
    }
  };

  return (
    <nav
      className="bg-nav border-b border-nav-border sticky top-0 z-50 shadow-archival-sm"
      style={{ borderBottomWidth: "var(--nav-border-width)" }}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-20">
          {/* Logo: sponsor seal opens the sponsor site (T99); otherwise show the W mark. */}
          <div className="flex items-center space-x-2">
            {brand.orgSealUrl &&
              (brand.orgUrl ? (
                <ExternalLink
                  href={brand.orgUrl}
                  aria-label={`${brand.orgName} website`}
                  className={isHome ? "flex items-start self-start pt-8 md:pt-16" : "flex items-center"}
                >
                  <img
                    src={brand.orgSealUrl}
                    alt={brand.orgName}
                    width={isHome ? 128 : 64}
                    height={isHome ? 128 : 64}
                    className={
                      isHome
                        ? "w-24 h-24 md:w-32 md:h-32 rounded-full bg-card ring-4 ring-card shadow-archival-md"
                        : "w-16 h-16 rounded-sm"
                    }
                  />
                </ExternalLink>
              ) : (
                <NavLink
                  to="/"
                  aria-label={`${brand.appName} home`}
                  className={isHome ? "flex items-start self-start pt-8 md:pt-16" : "flex items-center"}
                >
                  <img
                    src={brand.orgSealUrl}
                    alt={brand.orgName}
                    width={isHome ? 128 : 64}
                    height={isHome ? 128 : 64}
                    className={
                      isHome
                        ? "w-24 h-24 md:w-32 md:h-32 rounded-full bg-card ring-4 ring-card shadow-archival-md"
                        : "w-16 h-16 rounded-sm"
                    }
                  />
                </NavLink>
              ))}
            <NavLink
              to="/"
              className="flex items-center space-x-2 font-heading text-xl font-semibold text-nav-foreground"
              aria-label={`${brand.appName} home`}
            >
              {!brand.orgSealUrl && (
                <div
                  className="w-8 h-8 bg-nav-mark rounded-sm flex items-center justify-center"
                  aria-hidden="true"
                >
                  <span className="text-nav-mark-foreground font-heading font-bold text-lg">W</span>
                </div>
              )}
              <span>{brand.appName}</span>
            </NavLink>
          </div>

          {/* Desktop Navigation */}
          {/* The wide menu needs about 860 px once a signed-in user has Contribute (T140), so it
              starts at lg (1024 px); below that the menu button takes over. */}
          <div className="hidden lg:flex items-center space-x-1">
            <NavLink
              to="/"
              end
              className="px-4 py-2 text-sm font-medium text-nav-muted hover:text-nav-foreground transition-colors"
              activeClassName="text-nav-active font-semibold"
            >
              Home
            </NavLink>
            <NavLink
              to="/search"
              className="px-4 py-2 text-sm font-medium text-nav-muted hover:text-nav-foreground transition-colors"
              activeClassName="text-nav-active font-semibold"
            >
              Catalog
            </NavLink>
            {/* T140: the contribute form is one click away on every page once signed in. */}
            {user && (
              <NavLink
                to="/contribute"
                className="px-4 py-2 text-sm font-medium text-nav-muted hover:text-nav-foreground transition-colors"
                activeClassName="text-nav-active font-semibold"
              
                onClick={stayOnEntryPage}
              >
                Contribute
              </NavLink>
            )}
            {/* The client's order (2026-12-20): Help before About, and Donate last before the
                user name or Login. The narrow-window menu below keeps the same order. */}
            <NavLink
              to="/help"
              className="px-4 py-2 text-sm font-medium text-nav-muted hover:text-nav-foreground transition-colors"
              activeClassName="text-nav-active font-semibold"
            >
              Help
            </NavLink>
            <NavLink
              to="/about"
              className="px-4 py-2 text-sm font-medium text-nav-muted hover:text-nav-foreground transition-colors"
              activeClassName="text-nav-active font-semibold"
            >
              About
            </NavLink>
            {brand.donateUrl && (
              <Button
                asChild
                size="sm"
                className="bg-[#ffc439] text-[#003087] hover:bg-[#f2ba36]"
              >
                <ExternalLink href={brand.donateUrl}>Donate</ExternalLink>
              </Button>
            )}
            {!user && (
              <NavLink
                to="/auth"
                state={loginState}
                className="px-4 py-2 text-sm font-medium text-nav-muted hover:text-nav-foreground transition-colors"
                activeClassName="text-nav-active font-semibold"
              >
                Login
              </NavLink>
            )}
            {user && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-nav-muted hover:text-nav-foreground hover:bg-transparent transition-colors"
                  >
                    <Avatar className="h-7 w-7">
                      <AvatarFallback className="text-xs bg-nav-mark/10 text-nav-mark">
                        {(user.username || user.email || "U").charAt(0).toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <span className="max-w-[120px] truncate">{capitalizeFirst(user.username || user.email || "")}</span>
                    <ChevronDown className="h-4 w-4 shrink-0 opacity-70" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  {user.is_staff === true && (
                    <DropdownMenuItem asChild>
                      <a href="/admin/">
                        <Settings className="mr-2 h-4 w-4" />
                        Admin Panel
                      </a>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onClick={() => navigate("/dashboard", { state: dashboardTabState })}>
                    <LayoutDashboard className="mr-2 h-4 w-4" />
                    {dashboardLabel}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setChangePasswordOpen(true)}>
                    <KeyRound className="mr-2 h-4 w-4" />
                    Change password
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={handleLogout}>
                    <LogOut className="mr-2 h-4 w-4" />
                    Logout
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>

          {/* Mobile menu button */}
          <button
            ref={mobileMenuButtonRef}
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileMenuOpen}
            className="lg:hidden inline-flex h-11 w-11 items-center justify-center rounded-md text-nav-muted hover:text-nav-foreground hover:bg-nav-foreground/10"
          >
            {mobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation */}
      {/* T133: never taller than the window below the bar; it scrolls instead (short or zoomed
          windows used to push the last links off screen). */}
      {mobileMenuOpen && (
        <div className="lg:hidden max-h-[calc(100dvh-5rem)] overflow-y-auto overscroll-contain bg-card border-t border-border">
          <div className="px-4 py-3 space-y-1">
            <NavLink
              to="/"
              end
              className="block px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted rounded-md"
              activeClassName="text-primary bg-secondary font-semibold"
              onClick={() => setMobileMenuOpen(false)}
            >
              Home
            </NavLink>
            <NavLink
              to="/search"
              className="block px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted rounded-md"
              activeClassName="text-primary bg-secondary font-semibold"
              onClick={() => setMobileMenuOpen(false)}
            >
              Catalog
            </NavLink>
            {user && (
              <NavLink
                to="/contribute"
                className="block px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted rounded-md"
                activeClassName="text-primary bg-secondary font-semibold"
                onClick={(event) => {
                  stayOnEntryPage(event);
                  setMobileMenuOpen(false);
                }}
              >
                Contribute
              </NavLink>
            )}
            <NavLink
              to="/help"
              className="block px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted rounded-md"
              activeClassName="text-primary bg-secondary font-semibold"
              onClick={() => setMobileMenuOpen(false)}
            >
              Help
            </NavLink>
            <NavLink
              to="/about"
              className="block px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted rounded-md"
              activeClassName="text-primary bg-secondary font-semibold"
              onClick={() => setMobileMenuOpen(false)}
            >
              About
            </NavLink>
            {brand.donateUrl && (
              <div className="py-2">
                <Button asChild className="w-full">
                  <ExternalLink href={brand.donateUrl} onClick={() => setMobileMenuOpen(false)}>
                    Donate
                  </ExternalLink>
                </Button>
              </div>
            )}
            {!user && (
              <NavLink
                to="/auth"
                state={loginState}
                className="block px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted rounded-md"
                activeClassName="text-primary bg-secondary font-semibold"
                onClick={() => setMobileMenuOpen(false)}
              >
                Login
              </NavLink>
            )}
            {user && (
              <>
                <div className="flex items-center gap-2 px-4 py-2 border-b border-border">
                  <Avatar className="h-8 w-8">
                    <AvatarFallback className="text-sm bg-primary/10 text-primary">
                      {(user.username || user.email || "U").charAt(0).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <span className="text-sm font-medium truncate">{user.username || user.email}</span>
                </div>
                {user.is_staff === true && (
                  <a
                    href="/admin/"
                    onClick={() => setMobileMenuOpen(false)}
                    className="w-full flex items-center px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted rounded-md text-left"
                  >
                    <Settings className="h-4 w-4 mr-2 shrink-0" />
                    Admin Panel
                  </a>
                )}
                <button
                  onClick={() => {
                    navigate("/dashboard", { state: dashboardTabState });
                    setMobileMenuOpen(false);
                  }}
                  className="w-full flex items-center px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted rounded-md text-left"
                >
                  <LayoutDashboard className="h-4 w-4 mr-2 shrink-0" />
                  {dashboardLabel}
                </button>
                <button
                  onClick={() => {
                    // This row leaves the page with the menu. Move focus to the menu button
                    // first, so the dialog has a control to return focus to when it closes.
                    mobileMenuButtonRef.current?.focus();
                    setChangePasswordOpen(true);
                    setMobileMenuOpen(false);
                  }}
                  className="w-full flex items-center px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted rounded-md text-left"
                >
                  <KeyRound className="h-4 w-4 mr-2 shrink-0" />
                  Change password
                </button>
                <button
                  onClick={() => handleLogout()}
                  className="w-full flex items-center px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted rounded-md text-left"
                >
                  <LogOut className="h-4 w-4 mr-2" />
                  Logout
                </button>
              </>
            )}
          </div>
        </div>
      )}

      <ChangePasswordForm
        open={changePasswordOpen}
        onOpenChange={setChangePasswordOpen}
        onSignOut={handleSignOutAndSignIn}
      />
    </nav>
  );
};
