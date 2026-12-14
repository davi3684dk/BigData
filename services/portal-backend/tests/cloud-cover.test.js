import assert from "node:assert/strict";
import test from "node:test";
import {
  cloudCoverCategories,
  cloudCoverCategory,
} from "../static/components/cloud-cover.js";

test("maps integer oktas to the requested cloud categories", () => {
  const expected = [
    "Clear", "Clear",
    "Mostly clear", "Mostly clear",
    "Partly cloudy",
    "Mostly cloudy", "Mostly cloudy",
    "Overcast", "Overcast",
  ];
  expected.forEach((category, oktas) => {
    assert.equal(cloudCoverCategory(oktas), category);
  });
});

test("rounds fractional oktas to the nearest category and handles missing or invalid values", () => {
  assert.equal(cloudCoverCategory(1.4), "Clear");
  assert.equal(cloudCoverCategory(1.5), "Mostly clear");
  for (const value of [null, undefined, "", NaN, -1, 9]) {
    assert.equal(cloudCoverCategory(value), "Unavailable");
  }
});

test("uses plain hyphens in cloud-cover legend ranges", () => {
  assert.deepEqual(
    cloudCoverCategories.map(category => category.range),
    ["0-1", "2-3", "4", "5-6", "7-8"],
  );
});
