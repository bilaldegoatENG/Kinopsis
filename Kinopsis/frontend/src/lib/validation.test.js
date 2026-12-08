import { describe, expect, it } from "vitest";
import { emailError, optionalPhoneError } from "./validation";

describe("account contact rules", () => {
  it("requires a valid email", () => {
    expect(emailError("")).toBe("Enter an email address");
    expect(emailError("   ")).toBe("Enter an email address");
    expect(emailError("not-an-email")).toBe("Enter a valid email address");
    expect(emailError(" pat@example.com ")).toBeNull();
  });

  it("accepts an empty phone but checks one that is given", () => {
    expect(optionalPhoneError("")).toBeNull();
    expect(optionalPhoneError("  ")).toBeNull();
    expect(optionalPhoneError("12")).toBe("Enter a valid phone number");
    expect(optionalPhoneError("71 123 456")).toBeNull();
  });
});
