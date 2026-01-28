const xml2js = require("xml2js");

const parser = new xml2js.Parser({
  explicitArray: false,
  ignoreAttrs: false
});

async function parseAirPriceResponse(xml) {
  const json = await parser.parseStringPromise(xml);

  const body = json["SOAP:Envelope"]["SOAP:Body"];
  const rsp = body["air:AirPriceRsp"];

  const results = rsp["air:AirPriceResult"];
  const solutions = results["air:AirPricingSolution"];

  // Normalize to array
  const pricingSolutions = Array.isArray(solutions)
    ? solutions
    : [solutions];

  // Segment dictionary
  const segmentList =
    results["air:AirSegmentList"]["air:AirSegment"];

  const segmentMap = {};
  (Array.isArray(segmentList) ? segmentList : [segmentList]).forEach(s => {
    segmentMap[s.$.Key] = s.$;
  });

  // ---------- BUILD RESPONSE ----------
  return pricingSolutions.map(solution => {
    const price = {
      key: solution.$.Key,
      totalPrice: solution.$.TotalPrice,
      basePrice: solution.$.BasePrice,
      taxes: solution.$.Taxes,
      refundable: solution.$.Refundable === "true"
    };

    // ---------- SEGMENTS ----------
    const segments = [];
    const journey =
      solution["air:Journey"] ||
      solution["air:AirPricingInfo"]["air:FareInfoRef"];

    const segmentRefs =
      solution["air:AirPricingInfo"]["air:BookingInfo"];

    (Array.isArray(segmentRefs) ? segmentRefs : [segmentRefs]).forEach(b => {
      const seg = segmentMap[b.$.SegmentRef];
      if (!seg) return;

      segments.push({
        key: seg.Key,
        carrier: seg.Carrier,
        flightNumber: seg.FlightNumber,
        from: seg.Origin,
        to: seg.Destination,
        departure: seg.DepartureTime,
        arrival: seg.ArrivalTime,
        equipment: seg.Equipment,
        group: seg.Group
      });
    });

    // ---------- FARE RULE SUMMARY ----------
    const rules = [];
    const fareRules = solution["air:FareRule"];

    if (fareRules) {
      const ruleList = Array.isArray(fareRules) ? fareRules : [fareRules];

      ruleList.forEach(rule => {
        const longs = rule["air:FareRuleLong"];
        if (!longs) return;

        (Array.isArray(longs) ? longs : [longs]).forEach(r => {
          // ONLY IMPORTANT CATEGORIES FOR FE
          if (["16", "33"].includes(r.$.Category)) {
            rules.push({
              category: r.$.Category,
              summary: r._.split("\n").slice(0, 3).join(" ")
            });
          }
        });
      });
    }

    return {
      price,
      segments,
      fareRules: rules
    };
  });
}

module.exports = { parseAirPriceResponse };
