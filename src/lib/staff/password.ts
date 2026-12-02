// Shared by the staff password forms and the account creation and reset handlers.
export function passwordChecks(password: string, email: string) {
  const emailName = email.split("@")[0]?.toLowerCase() ?? "";
  return [
    { label: "at least 12 characters", passed: password.length >= 12 },
    { label: "a lowercase letter", passed: /[a-z]/.test(password) },
    { label: "an uppercase letter", passed: /[A-Z]/.test(password) },
    { label: "a number", passed: /\d/.test(password) },
    { label: "a symbol", passed: /[^A-Za-z0-9]/.test(password) },
    { label: "not your email name", passed: emailName.length < 3 || !password.toLowerCase().includes(emailName) },
    { label: "not a common password", passed: !/^(password|happyvendors|qwerty|letmein|welcome)/i.test(password) },
  ];
}

export function passwordProblems(password: string, email: string): string[] {
  return passwordChecks(password, email).filter((check) => !check.passed).map((check) => check.label);
}
