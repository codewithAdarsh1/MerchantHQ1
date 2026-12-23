import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAutoHashtags,
  buildStorefrontUrl,
  buildWhatsAppOrderLink,
  extractHashtags,
  formatCampaignCaptionWithTagsAndLinks,
} from "./campaign-helpers.ts";

test("extractHashtags deduplicates hashtags case-insensitively", () => {
  const tags = extractHashtags("Fresh deal #OrganicHoney #Fresh #organichoney #Local");
  assert.deepEqual(tags, ["#OrganicHoney", "#Fresh", "#Local"]);
});

test("buildAutoHashtags generates product, store, and category tags", () => {
  const tags = buildAutoHashtags({
    productName: "Organic Honey",
    businessCategory: "grocery_mart",
    businessName: "Himalayan Mart",
  });
  assert.ok(tags.includes("#OrganicHoney"));
  assert.ok(tags.length >= 3 && tags.length <= 5);
});

test("formatCampaignCaptionWithTagsAndLinks attaches storefront URL, WhatsApp link, and hashtags without duplicates", () => {
  const storeUrl = buildStorefrontUrl("https://shop.example.com/", "demo");
  const waUrl = buildWhatsAppOrderLink("+977 9841000000", "Silk Kurti");
  assert.equal(storeUrl, "https://shop.example.com/store/demo");
  assert.ok(waUrl?.startsWith("https://wa.me/9779841000000?text="));

  const caption = formatCampaignCaptionWithTagsAndLinks({
    baseCaption: "Festive drop now in stock! #SilkKurti",
    productName: "Silk Kurti",
    businessCategory: "apparel_fashion",
    businessName: "Sana Boutique",
    storeUrl,
    waOrderUrl: waUrl,
  });

  assert.ok(caption.includes("https://shop.example.com/store/demo"));
  assert.ok(caption.includes("https://wa.me/9779841000000"));
  assert.ok(caption.includes("#SilkKurti"));
  assert.equal(caption.match(/#SilkKurti/gi)?.length, 1);
  assert.ok(extractHashtags(caption).length >= 3);
});
