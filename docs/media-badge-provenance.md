# Media badge provenance and rights

Kinora's text pills report the metadata the app received. They are not certificates, device endorsements, content advice or evidence of decoded video, Atmos, DTS:X, passthrough or the physical output. Playback diagnostics keep measured video dimensions distinct from manifest values.

| Family | What the app may report | What the repository does not include |
| --- | --- | --- |
| Age and content | A conservatively recognized source rating value as a neutral text pill; no system or country assumed from a bare value. Unknown values are omitted. | Official images, rating-system branding, or claims that a given item has an authority's rating. |
| 4K and 8K | A descriptive text class only when both video dimensions meet the relevant image thresholds (3840×2160 and 7680×4320). | CTA or any display-manufacturer certification logo. |
| Audio | Structured catalogue options, or the selected stream's declared codec and known rendition channel count. A channel count is not permission to assume a 5.1 or 7.1 layout; ordinary E-AC-3 does not prove object audio. A group codec guess does not establish which manifest audio rendition was selected. | Vendor logos, fake capability or decoded-output badges. |

## Rights and upstream guidance

- [BBFC digital/streaming terms](https://www.bbfc.co.uk/using-a-bbfc-age-rating/vod-and-streaming-services) say their licence is required for use of their age ratings on VoD/streaming services; this includes non-logo labels for their classifications. The [separate BBFC listings guidance](https://www.bbfc.co.uk/using-a-bbfc-age-rating/for-film-tv-listing-services-and-other-uses) does not imply a mixed catalogue/playback app can apply listings-only terms. This build suppresses explicitly identified BBFC classifications. It does not use a sourced value to infer an authority.
- [MPA terms of use](https://www.filmratings.com/terms-of-use/) do not grant general permission to redistribute their site content and logos. [TV Parental Guidelines streaming guidance](https://www.tvguidelines.org/resources/RatingsBestPracticesGuidanceForStreamingServices_2021.pdf) recommends age-based codes and applicable descriptors; this implementation does not copy the artwork.
- [CTA Video Division](https://www.cta.tech/member-groups/video-division/) describes UHD logo programmes for qualifying displays, not media streams. Kinora's resolution pills name the stream's pixel class, not the output display or its certification.
- [Dolby licensing](https://professional.dolby.com/licensing) and [DTS terms](https://dts.com/terms-conditions/) do not grant general artwork redistribution. [Dolby's HLS signalling guidance](https://ott.dolby.com/OnDelKits/DDP/Dolby_Digital_Plus_Online_Delivery_Kit_v1.5/Documentation/Playback/SDM/help_files/topics/r_hls_signal_atmos_ddp.html) distinguishes an audio coding indicator from bare E-AC-3. [RFC 8216](https://www.rfc-editor.org/rfc/rfc8216.html#section-4.3.4.1) defines HLS channel counts and explains why a multivariant codec declaration need not apply to the alternative currently selected.

Unverified SVGs from the former production asset directory are not bundled. This does not rewrite repository history or make a legal determination about its contents. Owner confirmation of redistribution rights, asset provenance, matched title/edit/territory and appropriate product use is still required before adding any authority artwork. If a provider cannot supply a structured fact, leave the corresponding claim unknown rather than reading it from the title.
