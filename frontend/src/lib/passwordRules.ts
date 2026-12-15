/** Shared password-strength validation for ResetPassword and ChangePasswordForm. */

export function validateNewPassword(
  password: string,
  requiredMessage = "Password is required",
): string | undefined {
  if (!password) {
    return requiredMessage;
  }
  if (password.length < 8) {
    return "Password must be at least 8 characters long";
  }
  if (!/[A-Z]/.test(password)) {
    return "Password must include at least one uppercase letter";
  }
  if (!/[a-z]/.test(password)) {
    return "Password must include at least one lowercase letter";
  }
  if (!/[0-9]/.test(password)) {
    return "Password must include at least one number";
  }
  if (!/[!@#$%^&*(),.?":{}|<>_\-+=\\[\];'/`~]/.test(password)) {
    return "Password must include at least one special character";
  }
  return undefined;
}

export function validatePasswordConfirmation(
  password: string,
  confirmPassword: string,
  requiredMessage = "Please confirm your password",
): string | undefined {
  if (!confirmPassword) {
    return requiredMessage;
  }
  if (password && confirmPassword !== password) {
    return "Passwords do not match";
  }
  return undefined;
}
