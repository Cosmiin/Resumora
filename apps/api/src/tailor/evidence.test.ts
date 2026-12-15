import { describe, expect, it } from "vitest";
import { cvQuote } from "./evidence.ts";

// The language level an ad asks for is read by the shared language rule (`languageVerdict`, tested in
// packages/shared/src/languages.test.ts); this file checks how a quote is found on the CV.
describe("cvQuote: the quote as the CV writes it", () => {
  const texts = ["Șef de tură la depozit", "Reconciliez extrasele bancare", "Ledgerly"];

  it("finds each part inside one text, also when the model wrote a cedilla for the comma below, and gives back the CV's letters", () => {
    expect(cvQuote("Şef de tură", texts)).toBe("Șef de tură");
    expect(cvQuote("șef", ["Un şef bun"])).toBe("şef");
    expect(cvQuote("Reconciliez | Ledgerly", texts)).toBe("Reconciliez | Ledgerly");
  });

  it("reads a letter written with a combining cedilla as one letter, on either side", () => {
    expect(cvQuote("Şef de tură", texts)).toBe("Șef de tură");
    expect(cvQuote("de tură", ["Şef de tură"])).toBe("de tură");
    expect(cvQuote("Şef de", ["Şef de tură"])).toBe("Şef de");
  });

  it("is null when a part is empty or is not on the CV as written", () => {
    expect(cvQuote("Șef de tură | Tallybook", texts)).toBeNull();
    expect(cvQuote("Ledgerly | ", texts)).toBeNull();
    expect(cvQuote("ledgerly", texts)).toBeNull();
  });
});
