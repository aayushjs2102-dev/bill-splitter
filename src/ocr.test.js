import { describe, it, expect } from "vitest";
import { parseOcrResponse, scanBillImage } from "./ocr.js";

const sample = {
  items: [
    { name: "Paneer Tikka", price: 320 },
    { name: "Garlic Naan", price: 80 },
  ],
  tax: 36,
  tip: 0,
  discount: 20,
  grand_total: 416,
};

describe("parseOcrResponse", () => {
  it("parses a clean JSON string", () => {
    const out = parseOcrResponse(JSON.stringify(sample));
    expect(out.items).toHaveLength(2);
    expect(out.items[0]).toEqual({ name: "Paneer Tikka", price: 320 });
    expect(out.tax).toBe(36);
    expect(out.discount).toBe(20);
    expect(out.grandTotal).toBe(416);
  });

  it("strips ```json code fences", () => {
    const wrapped = "```json\n" + JSON.stringify(sample) + "\n```";
    const out = parseOcrResponse(wrapped);
    expect(out.items).toHaveLength(2);
  });

  it("extracts the first JSON object even with prose around it", () => {
    const messy = `Here is the bill data:\n${JSON.stringify(sample)}\nHope this helps!`;
    const out = parseOcrResponse(messy);
    expect(out.tax).toBe(36);
  });

  it("coerces string numbers and trims item names", () => {
    const raw = JSON.stringify({
      items: [{ name: "  Latte  ", price: "180" }],
      tax: "9",
      tip: "0",
      discount: "0",
      grand_total: "189",
    });
    const out = parseOcrResponse(raw);
    expect(out.items[0].name).toBe("Latte");
    expect(out.items[0].price).toBe(180);
    expect(out.tax).toBe(9);
  });

  it("drops empty item entries", () => {
    const raw = JSON.stringify({ items: [{ name: "", price: 0 }, { name: "Chai", price: 40 }] });
    const out = parseOcrResponse(raw);
    expect(out.items).toHaveLength(1);
    expect(out.items[0].name).toBe("Chai");
  });

  it("defaults missing fees to 0", () => {
    const out = parseOcrResponse(JSON.stringify({ items: [] }));
    expect(out.tax).toBe(0);
    expect(out.tip).toBe(0);
    expect(out.discount).toBe(0);
    expect(out.grandTotal).toBe(0);
  });

  it("throws on non-JSON garbage", () => {
    expect(() => parseOcrResponse("sorry I can't read this")).toThrow();
  });

  it("throws on empty input", () => {
    expect(() => parseOcrResponse("")).toThrow();
  });
});

describe("scanBillImage", () => {
  // Tests inject a trivial encoder so they don't depend on browser canvas APIs.
  const stubEncoder = async () => ({ imageBase64: "AAAA", mimeType: "image/jpeg" });

  it("POSTs {imageBase64, mimeType} and parses the {content} response", async () => {
    const blob = new Blob([new Uint8Array([0xff, 0xd8])], { type: "image/jpeg" });

    let captured;
    const fakeFetch = async (url, init) => {
      captured = { url, init };
      return {
        ok: true,
        status: 200,
        json: async () => ({ content: JSON.stringify(sample) }),
        text: async () => "",
      };
    };

    const out = await scanBillImage(blob, { fetchImpl: fakeFetch, encoder: stubEncoder });
    expect(out.items).toHaveLength(2);
    expect(out.grandTotal).toBe(416);

    expect(captured.url).toBe("/api/scan");
    const body = JSON.parse(captured.init.body);
    expect(body.imageBase64).toBe("AAAA");
    expect(body.mimeType).toBe("image/jpeg");
  });

  it("surfaces network errors", async () => {
    const blob = new Blob([new Uint8Array([0x00])], { type: "image/jpeg" });
    const fakeFetch = async () => {
      throw new TypeError("Failed to fetch");
    };
    await expect(
      scanBillImage(blob, { fetchImpl: fakeFetch, encoder: stubEncoder })
    ).rejects.toThrow(/scan service/i);
  });

  it("surfaces non-200 responses", async () => {
    const blob = new Blob([new Uint8Array([0x00])], { type: "image/jpeg" });
    const fakeFetch = async () => ({
      ok: false,
      status: 500,
      text: async () => `{"error":"OPENROUTER_API_KEY not configured"}`,
    });
    await expect(
      scanBillImage(blob, { fetchImpl: fakeFetch, encoder: stubEncoder })
    ).rejects.toThrow(/500/);
  });
});
