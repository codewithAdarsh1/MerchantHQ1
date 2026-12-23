import test from "node:test";
import assert from "node:assert/strict";
import { buildPlatformPosts, stripUglyLinksAndTags } from "./social-copy";

const LEGACY_UGLY_CAPTION =
    "Enjoy fluffy, premium quality rice at just NPR 140 / kg delivered straight to your doorstep within 45 minutes across the valley. Send us a DM or WhatsApp message now to place your order! #SitaShresthaFresh #BasmatiRice #KathmanduGroceries\n\nOrder directly on WhatsApp: https://wa.me/9779847260325?text=Hi!%20I%20want%20to%20order%20from%20this%20campaign.\n\nhttps://ais-dev.run.app/campaigns";

test("stripUglyLinksAndTags removes wa.me self-links and internal /campaigns URLs", () => {
    const cleaned = stripUglyLinksAndTags(LEGACY_UGLY_CAPTION);
    assert.ok(!cleaned.body.includes("wa.me"));
    assert.ok(!cleaned.body.includes("/campaigns"));
    assert.ok(!cleaned.body.includes("#BasmatiRice"));
    assert.deepEqual(cleaned.existingTags, [
        "#SitaShresthaFresh",
        "#BasmatiRice",
        "#KathmanduGroceries",
    ]);
});

test("buildPlatformPosts tailors copy and hashtag density for every social channel", () => {
    const posts = buildPlatformPosts({
        rawCaption: LEGACY_UGLY_CAPTION,
        productName: "Basmati Rice",
        businessName: "Sita Shrestha Fresh",
        businessCategory: "grocery_mart",
        location: "Kathmandu",
        storeUrl: "https://shop.example.com/store/sita",
    });

    assert.equal(posts.whatsapp.hashtags.length, 0);
    assert.ok(!posts.whatsapp.copy.includes("#"));
    assert.ok(!posts.whatsapp.copy.includes("wa.me"));
    assert.ok(!posts.whatsapp.copy.includes("/campaigns"));
    assert.ok(!/https?:\/\//i.test(posts.whatsapp.copy));

    assert.ok(posts.instagram.hashtags.length >= 10 && posts.instagram.hashtags.length <= 15);
    assert.ok(posts.instagram.copy.includes("#BasmatiRice"));

    assert.ok(posts.facebook.hashtags.length >= 3 && posts.facebook.hashtags.length <= 6);

    assert.ok(posts.linkedin.hashtags.length >= 3 && posts.linkedin.hashtags.length <= 4);
    assert.ok(posts.linkedin.copy.toLowerCase().includes("bulk"));

    assert.ok(posts.twitter.copy.length <= 280);
    assert.ok(posts.twitter.hashtags.length >= 2 && posts.twitter.hashtags.length <= 3);
});
