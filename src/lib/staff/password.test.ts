import { expect, it } from "vitest";
import { passwordChecks, passwordProblems } from "./password";

it("checks lowercase and uppercase independently", () => {
  expect(passwordProblems("ALL-UPPERCASE-9", "supplier@example.org")).toEqual(["a lowercase letter"]);
  expect(passwordProblems("all-lowercase-9", "supplier@example.org")).toEqual(["an uppercase letter"]);
});

it("checks common prefixes and the email name case-insensitively", () => {
  const email = "Team@example.org";
  expect(passwordProblems("Welcome-TEAM-94!", email)).toEqual(["not your email name", "not a common password"]);
  expect(passwordChecks("Purple-River-94!", email).every((check) => check.passed)).toBe(true);
});
