import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { MAIN_CONTENT_ID } from "@/components/SkipLink";
import { useToast } from "@/hooks/use-toast";
import { Formik, Form, Field, FormikHelpers } from "formik";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useEffect, useMemo } from "react";
import { syncCurrentUser } from "@/lib/auth";
import { requestMessage } from "@/lib/requestMessage";
import { AFTER_EMAIL_STATE } from "@/lib/returnPath";
import { passwordPost } from "@/services/account";
import { useSiteInfo } from "@/hooks/useSiteInfo";
import { resolveSiteBrand } from "@/services/site";

interface ResetPasswordValues {
  password: string;
  confirmPassword: string;
}

const validateResetPassword = (
  values: ResetPasswordValues
): Partial<Record<keyof ResetPasswordValues, string>> => {
  const errors: Partial<Record<keyof ResetPasswordValues, string>> = {};

  if (!values.password) {
    errors.password = "Password is required";
  } else if (values.password.length < 8) {
    errors.password = "Password must be at least 8 characters long";
  } else {
    // Strong password: at least one upper, one lower, one digit, one symbol
    if (!/[A-Z]/.test(values.password)) {
      errors.password = "Password must include at least one uppercase letter";
    } else if (!/[a-z]/.test(values.password)) {
      errors.password = "Password must include at least one lowercase letter";
    } else if (!/[0-9]/.test(values.password)) {
      errors.password = "Password must include at least one number";
    } else if (!/[!@#$%^&*(),.?":{}|<>_\-+=\\[\];'/`~]/.test(values.password)) {
      errors.password = "Password must include at least one special character";
    }
  }

  if (!values.confirmPassword) {
    errors.confirmPassword = "Please confirm your password";
  } else if (values.password && values.confirmPassword !== values.password) {
    errors.confirmPassword = "Passwords do not match";
  }

  return errors;
};

const ResetPassword = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const brand = resolveSiteBrand(useSiteInfo());

  const uid = useMemo(
    () => searchParams.get("uid")?.trim() ?? "",
    [searchParams]
  );
  const token = useMemo(
    () => searchParams.get("token")?.trim() ?? "",
    [searchParams]
  );

  useEffect(() => {
    if (!uid || !token) {
      toast({
        title: "Invalid reset link",
        description: "The password reset link is missing or invalid. Please request a new reset email.",
        variant: "destructive",
      });
    }
  }, [uid, token, toast]);

  const handleSubmit = async (
    values: ResetPasswordValues,
    { setSubmitting }: FormikHelpers<ResetPasswordValues>
  ) => {
    if (!uid || !token) {
      toast({
        title: "Unable to reset password",
        description: "The password reset link is missing or invalid. Please request a new reset email.",
        variant: "destructive",
      });
      setSubmitting(false);
      return;
    }

    try {
      const data = await passwordPost("reset-password", { uid, token, password: values.password });
      await syncCurrentUser().catch(() => {});
      toast({ title: "Password updated", description: data.detail });
      // T142: this tab was opened from the reset email. Say so, so the sign-in
      // that follows may use the page remembered before the email was sent.
      navigate("/auth", { replace: true, state: AFTER_EMAIL_STATE });

    } catch (err) {
      toast({
        title: "Unable to reset password",
        description: err instanceof Error ? err.message : requestMessage(),
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <Navigation />

      <main
        id={MAIN_CONTENT_ID}
        tabIndex={-1}
        className="flex-1 bg-background flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8 focus:outline-none"
      >
        <Card className="w-full max-w-md shadow-archival-lg">
          <CardHeader className="space-y-1 p-4 sm:p-6">
            {/* The page title, so an <h1> rather than a CardTitle (same as Auth.tsx). */}
            <h1 className="font-heading text-2xl text-center leading-snug">
              Reset your password
            </h1>
            <CardDescription className="text-center">
              Choose a new password for your {brand.appName} account.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 sm:p-6 pt-0">
            <Formik
              initialValues={{ password: "", confirmPassword: "" }}
              validate={validateResetPassword}
              validateOnMount
              onSubmit={handleSubmit}
            >
              {({ errors, touched, isSubmitting, isValid }) => (
                <Form className="space-y-2 sm:space-y-4 pt-2 sm:pt-4">
                  <div className="space-y-1 sm:space-y-2">
                    <Label htmlFor="new-password">New password</Label>
                    <Field
                      as={Input}
                      id="new-password"
                    autoComplete="new-password"
                      name="password"
                      type="password"
                      placeholder="Enter a new password"
                      aria-invalid={!!(touched.password && errors.password)}
                      aria-describedby={touched.password && errors.password ? "new-password-error" : undefined}
                      className={touched.password && errors.password ? "border-destructive" : ""}
                    />
                    {touched.password && errors.password && (
                      <p id="new-password-error" className="text-sm text-destructive">
                        {errors.password}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1 sm:space-y-2">
                    <Label htmlFor="confirm-password">Confirm password</Label>
                    <Field
                      as={Input}
                      id="confirm-password"
                    autoComplete="new-password"
                      name="confirmPassword"
                      type="password"
                      placeholder="Re-enter your new password"
                      aria-invalid={!!(touched.confirmPassword && errors.confirmPassword)}
                      aria-describedby={touched.confirmPassword && errors.confirmPassword ? "confirm-password-error" : undefined}
                      className={touched.confirmPassword && errors.confirmPassword ? "border-destructive" : ""}
                    />
                    {touched.confirmPassword && errors.confirmPassword && (
                      <p id="confirm-password-error" className="text-sm text-destructive">
                        {errors.confirmPassword}
                      </p>
                    )}
                  </div>

                  <Button
                    type="submit"
                    className="w-full"
                    disabled={!isValid || isSubmitting || !uid || !token}
                  >
                    {isSubmitting ? "Resetting password..." : "Reset password"}
                  </Button>
                </Form>
              )}
            </Formik>
          </CardContent>
        </Card>
      </main>

      <Footer />
    </div>
  );
};

export default ResetPassword;

