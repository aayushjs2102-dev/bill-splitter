import { describe, it, expect } from "vitest";
import {
  computeSplit,
  rupeesToPaise,
  largestRemainderRound,
  findUnassignedItems,
  formatSummary,
} from "./split.js";

const P = (a, b, c) => ({ id: a, name: b });

describe("rupeesToPaise", () => {
  it("rounds to nearest paisa", () => {
    expect(rupeesToPaise(1)).toBe(100);
    expect(rupeesToPaise(1.23)).toBe(123);
    expect(rupeesToPaise(0.99)).toBe(99);
  });
});

describe("largestRemainderRound", () => {
  it("floors and distributes remainder to largest fractions", () => {
    const raw = new Map([
      ["a", 10.6],
      ["b", 10.6],
      ["c", 10.8],
    ]);
    const out = largestRemainderRound(raw, 32); // floor sum = 30, remainder = 2
    expect(out.get("a") + out.get("b") + out.get("c")).toBe(32);
    // c has largest frac (0.8), then a/b tie -> c gets +1 first, then one of a/b
    expect(out.get("c")).toBe(11);
  });

  it("sums exactly to target with negative remainder", () => {
    const raw = new Map([
      ["a", 5.1],
      ["b", 5.1],
      ["c", 5.1],
    ]);
    // sum of values ~ 15.3, target = 15 => floor sum = 15, remainder 0
    const out = largestRemainderRound(raw, 15);
    expect(out.get("a") + out.get("b") + out.get("c")).toBe(15);
  });
});

describe("findUnassignedItems", () => {
  it("flags items with no sharers", () => {
    const items = [
      { name: "Pizza", price: 500, sharerIds: ["x"] },
      { name: "Soda", price: 50, sharerIds: [] },
      { name: "Fries", price: 100 },
    ];
    const r = findUnassignedItems(items);
    expect(r.map((x) => x.index)).toEqual([1, 2]);
  });
});

describe("computeSplit", () => {
  const people = [P("a", "Alice"), P("b", "Bob"), P("c", "Carol")];

  it("splits a single item equally among its sharers", () => {
    const r = computeSplit({
      people,
      payerId: "a",
      items: [{ name: "Pizza", price: 300, sharerIds: ["a", "b", "c"] }],
    });
    expect(r.totalPaise).toBe(30000);
    const owed = Object.fromEntries(r.perPerson.map((p) => [p.id, p.owedPaise]));
    expect(owed.a + owed.b + owed.c).toBe(30000);
    expect(owed.a).toBe(10000);
    expect(owed.b).toBe(10000);
    expect(owed.c).toBe(10000);
  });

  it("splits unevenly when sharers differ by item", () => {
    const r = computeSplit({
      people,
      payerId: "a",
      items: [
        { name: "Pizza", price: 300, sharerIds: ["a", "b", "c"] }, // each: 100
        { name: "Beer", price: 200, sharerIds: ["a", "b"] }, // each: 100
      ],
    });
    const owed = Object.fromEntries(r.perPerson.map((p) => [p.id, p.owedPaise]));
    expect(owed.a).toBe(20000);
    expect(owed.b).toBe(20000);
    expect(owed.c).toBe(10000);
    expect(owed.a + owed.b + owed.c).toBe(r.totalPaise);
  });

  it("distributes tax and tip proportional to item subtotals", () => {
    const r = computeSplit({
      people,
      payerId: "a",
      items: [
        { name: "Dish1", price: 100, sharerIds: ["a"] },
        { name: "Dish2", price: 300, sharerIds: ["b"] },
      ],
      tax: 20, // 5% of 400
      tip: 40, // 10%
    });
    // Alice subtotal 100, Bob subtotal 300. Fees total 60. Alice gets 15, Bob 45.
    const owed = Object.fromEntries(r.perPerson.map((p) => [p.id, p.owedPaise]));
    expect(owed.a).toBe(11500); // 100 + 15
    expect(owed.b).toBe(34500); // 300 + 45
    expect(owed.c).toBe(0);
    expect(owed.a + owed.b + owed.c).toBe(r.totalPaise);
  });

  it("applies discount proportionally", () => {
    const r = computeSplit({
      people,
      payerId: "a",
      items: [
        { name: "X", price: 100, sharerIds: ["a"] },
        { name: "Y", price: 100, sharerIds: ["b"] },
      ],
      discount: 20,
    });
    const owed = Object.fromEntries(r.perPerson.map((p) => [p.id, p.owedPaise]));
    expect(owed.a).toBe(9000);
    expect(owed.b).toBe(9000);
    expect(owed.a + owed.b + owed.c).toBe(r.totalPaise);
  });

  it("rounding makes shares sum exactly to total even for awkward numbers", () => {
    const r = computeSplit({
      people,
      payerId: "a",
      // 100 / 3 is 33.33... per person
      items: [{ name: "Thing", price: 100, sharerIds: ["a", "b", "c"] }],
      tax: 0.07, // introduces further rounding pressure
    });
    const sum = r.perPerson.reduce((s, p) => s + p.owedPaise, 0);
    expect(sum).toBe(r.totalPaise);
  });

  it("warns when an item has no sharers", () => {
    const r = computeSplit({
      people,
      payerId: "a",
      items: [
        { name: "Mystery", price: 100, sharerIds: [] },
        { name: "Pizza", price: 300, sharerIds: ["a", "b"] },
      ],
    });
    expect(r.unassignedItems).toHaveLength(1);
    expect(r.unassignedItems[0].item.name).toBe("Mystery");
    // The unassigned item isn't included in total
    expect(r.totalPaise).toBe(30000);
  });

  it("single person bill: payer owes themselves the full total", () => {
    const r = computeSplit({
      people: [P("a", "Solo")],
      payerId: "a",
      items: [{ name: "Meal", price: 250, sharerIds: ["a"] }],
      tax: 25,
    });
    expect(r.totalPaise).toBe(27500);
    expect(r.perPerson[0].owedPaise).toBe(27500);
    expect(r.perPerson[0].isPayer).toBe(true);
  });

  it("payer-only item: only payer pays for it", () => {
    const r = computeSplit({
      people,
      payerId: "a",
      items: [
        { name: "Shared", price: 300, sharerIds: ["a", "b", "c"] },
        { name: "Alice extra", price: 60, sharerIds: ["a"] },
      ],
    });
    const owed = Object.fromEntries(r.perPerson.map((p) => [p.id, p.owedPaise]));
    expect(owed.a).toBe(16000);
    expect(owed.b).toBe(10000);
    expect(owed.c).toBe(10000);
  });

  it("stress: random-ish split still sums exactly", () => {
    const r = computeSplit({
      people,
      payerId: "a",
      items: [
        { name: "a1", price: 123.45, sharerIds: ["a", "b"] },
        { name: "a2", price: 67.89, sharerIds: ["b", "c"] },
        { name: "a3", price: 199.0, sharerIds: ["a", "b", "c"] },
        { name: "a4", price: 10.1, sharerIds: ["a"] },
      ],
      tax: 23.45,
      tip: 15.6,
      discount: 7.77,
    });
    const sum = r.perPerson.reduce((s, p) => s + p.owedPaise, 0);
    expect(sum).toBe(r.totalPaise);
  });
});

describe("formatSummary", () => {
  it("excludes payer from the owed list", () => {
    const people = [P("a", "Alice"), P("b", "Bob")];
    const r = computeSplit({
      people,
      payerId: "a",
      items: [{ name: "x", price: 200, sharerIds: ["a", "b"] }],
    });
    const text = formatSummary(r, people, "a");
    expect(text).toContain("Paid by: Alice");
    expect(text).toContain("Bob: ₹100.00");
    expect(text).not.toContain("Alice: ₹");
  });
});
