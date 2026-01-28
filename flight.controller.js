const axios = require("axios");
const xml2js = require("xml2js");

// ===== Travelport Credentials =====
const USERNAME = "Universal APi/uAPI6611112177-e44dc827";
const PASSWORD = "j/2H=3Bp4t";
const TARGET_BRANCH = "P4914220";

const ENDPOINT =
  "https://apac.universal-api.travelport.com/B2BGateway/connect/uAPI/AirService";

// ======================================================
// FLIGHT SEARCH CONTROLLER
// ======================================================
exports.flightSearch = async (req, res) => {
  try {
    const model = req.body;

    const traceId = "FLT_" + Date.now();

    const xml = buildLowFareSearchXML(model, traceId);

    console.log("========== FLIGHT SEARCH REQUEST ==========");
    console.log(xml);

    const responseXml = await sendRequest(xml);

    console.log("========== FLIGHT SEARCH RESPONSE ==========");
    console.log(responseXml);

    if (responseXml.includes("<SOAP:Fault")) {
      return res.status(400).json({
        success: false,
        error: "Travelport error",
        raw: responseXml
      });
    }

    const flights = await parseLowFareResponse(responseXml);

    res.json({
      success: true,
      traceId,
      flights
    });

  } catch (err) {
    console.error("FLIGHT SEARCH ERROR:", err);
    res.status(500).json({ error: err.message });
  }
};


function buildLowFareSearchXML(model, traceId) {
  const {
    origin,
    destination,
    departDate,
    returnDate,
    tripType,
    adults,
    children,
    infants
  } = model;

  let passengerXml = "";

  let index = 1;

  for (let i = 0; i < adults; i++) {
    passengerXml += `
<com:SearchPassenger Code="ADT" BookingTravelerRef="PAX${index++}" />`;
  }

  for (let i = 0; i < children; i++) {
    passengerXml += `
<com:SearchPassenger Code="CNN" BookingTravelerRef="PAX${index++}" Age="10" />`;
  }

  for (let i = 0; i < infants; i++) {
    passengerXml += `
<com:SearchPassenger Code="INF" BookingTravelerRef="PAX${index++}" PricePTCOnly="true" Age="1" />`;
  }

  return `
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
 <soap:Body>
  <air:LowFareSearchReq
      xmlns:air="http://www.travelport.com/schema/air_v52_0"
      xmlns:com="http://www.travelport.com/schema/common_v52_0"
      AuthorizedBy="MNM"
      TraceId="${traceId}"
      TargetBranch="${TARGET_BRANCH}">

   <com:BillingPointOfSaleInfo OriginApplication="UAPI"/>

   <!-- OUTBOUND -->
   <air:SearchAirLeg>
    <air:SearchOrigin>
      <com:CityOrAirport Code="${origin}" />
    </air:SearchOrigin>
    <air:SearchDestination>
      <com:CityOrAirport Code="${destination}" />
    </air:SearchDestination>
    <air:SearchDepTime PreferredTime="${departDate}" />
   </air:SearchAirLeg>

   ${tripType === "RoundTrip" ? `
   <air:SearchAirLeg>
    <air:SearchOrigin>
      <com:CityOrAirport Code="${destination}" />
    </air:SearchOrigin>
    <air:SearchDestination>
      <com:CityOrAirport Code="${origin}" />
    </air:SearchDestination>
    <air:SearchDepTime PreferredTime="${returnDate}" />
   </air:SearchAirLeg>` : ""}

   <air:AirSearchModifiers>
     <air:PreferredProviders>
       <com:Provider Code="1G"/>
     </air:PreferredProviders>
   </air:AirSearchModifiers>

   ${passengerXml}

   <air:AirPricingModifiers ETicketability="Yes" FaresIndicator="AllFares"/>

  </air:LowFareSearchReq>
 </soap:Body>
</soap:Envelope>`;
}




async function parseLowFareResponse(xml) {
  const parsed = await xml2js.parseStringPromise(xml, {
    explicitArray: false,
    ignoreAttrs: false,
    tagNameProcessors: [n => n.replace(/^.*:/, "")]
  });

  const rsp = parsed?.Envelope?.Body?.LowFareSearchRsp;
  if (!rsp) return [];

  const toArray = v => (Array.isArray(v) ? v : v ? [v] : []);

  // ----------------------------------
  // Build AirSegment map
  // ----------------------------------
  const segmentMap = {};
  toArray(rsp.AirSegmentList?.AirSegment).forEach(seg => {
    segmentMap[seg.$.Key] = {
      key: seg.$.Key,
      from: seg.$.Origin,
      to: seg.$.Destination,
      carrier: seg.$.Carrier,
      flightNumber: seg.$.FlightNumber,
      distance: seg.$.Distance || null,
      departure: seg.$.DepartureTime,
      arrival: seg.$.ArrivalTime,
      duration: seg.$.FlightTime,
      equipment: seg.$.Equipment,
      group: seg.$.Group
    };
  });

  // ----------------------------------
  // Parse pricing
  // ----------------------------------
  const pricePoints = toArray(rsp.AirPricePointList?.AirPricePoint);

  return pricePoints.map(pp => {
    const outbound = [];
    const inbound = [];

    const pricingInfos = toArray(pp.AirPricingInfo);

    pricingInfos.forEach(pi => {
      const flightOptions = toArray(pi.FlightOptionsList?.FlightOption);

      flightOptions.forEach(option => {
        const options = toArray(option.Option);

        options.forEach(opt => {
          const bookingInfos = toArray(opt.BookingInfo);

          bookingInfos.forEach(bi => {
            const segKey = bi.$?.SegmentRef;
            const seg = segmentMap[segKey];
            if (!seg) return;

            if (seg.group === "0") {
              if (!outbound.find(s => s.key === seg.key))
                outbound.push(seg);
            } else if (seg.group === "1") {
              if (!inbound.find(s => s.key === seg.key))
                inbound.push(seg);
            }
          });
        });
      });
    });

    return {
      key: pp.$.Key,
      totalPrice: pp.$.TotalPrice,
      basePrice: pp.$.BasePrice,
      taxes: pp.$.Taxes,
      refundable: pp.$.Refundable === "true",
      outbound,
      return: inbound
    };
  });
}




// air price


const parser = new xml2js.Parser({
  explicitArray: false,
  ignoreAttrs: false
});
function extractAirPricingSolutionXml(airPriceRspXml) {
  const match = airPriceRspXml.match(
    /<air:AirPricingSolution[\s\S]*?<\/air:AirPricingSolution>/g
  );

  if (!match || !match.length) {
    throw new Error("AirPricingSolution not found in AirPriceRsp");
  }

  return match;
}

async function parseAirPriceResponse(xml, requestSegments) {
  const json = await parser.parseStringPromise(xml);

  const rsp =
    json["SOAP:Envelope"]["SOAP:Body"]["air:AirPriceRsp"];

  const result = rsp["air:AirPriceResult"];
  const solutions = result["air:AirPricingSolution"];

  const pricingSolutions = Array.isArray(solutions)
    ? solutions
    : [solutions];

  return pricingSolutions.map(solution => {
    // ---------- PRICE ----------
    const price = {
      key: solution.$.Key,
      totalPrice: solution.$.TotalPrice,
      basePrice: solution.$.BasePrice,
      taxes: solution.$.Taxes,
      refundable: solution.$.Refundable === "true"
    };

    // ✅ SEGMENTS = SAME AS SEARCH (SAFE)
    const segments = requestSegments.map(s => ({
      key: s.key,
      carrier: s.carrier,
      flightNumber: s.flightNumber,
      from: s.origin,
      to: s.destination,
      departure: s.departure,
      arrival: s.arrival,
      equipment: s.equipment,
      group: s.group
    }));

    // ---------- FARE RULE SUMMARY ----------
    const fareRules = [];
    const rules = solution["air:FareRule"];

    if (rules) {
      (Array.isArray(rules) ? rules : [rules]).forEach(rule => {
        const longs = rule["air:FareRuleLong"];
        if (!longs) return;

        (Array.isArray(longs) ? longs : [longs]).forEach(r => {
          if (["16", "33"].includes(r.$.Category)) {
            fareRules.push({
              category: r.$.Category,
              summary: r._.split("\n").slice(0, 2).join(" ")
            });
          }
        });
      });
    }

    return {
      price,
      segments,
      fareRules,
    };
  });
}




exports.flightPrice = async (req, res) => {
  try {
    const traceId = "PRICE_" + Date.now();
    const { segments, passengers } = req.body;

    if (!segments?.length) {
      return res.status(400).json({ error: "segments required" });
    }

    const xml = buildAirPriceXML(segments, passengers, traceId);
    const responseXml = await sendRequest(xml);

    // 1️⃣ Parse for UI
    const pricingSolutions =
      await parseAirPriceResponse(responseXml, segments);

    // 2️⃣ Extract RAW AirPricingSolution XML
    const airPricingSolutionXmlList =
      extractAirPricingSolutionXml(responseXml);

    // 3️⃣ Store per pricingKey
    req.session.pricedSolutions = {};
    pricingSolutions.forEach((s, index) => {
      req.session.pricedSolutions[s.price.key] =
        airPricingSolutionXmlList[index];
    });

    res.json({
      success: true,
      traceId,
      solutions: pricingSolutions
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
};






function buildAirPriceXML(segments, passengers, traceId) {
  return `
<soapenv:Envelope
  xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"
  xmlns:air="http://www.travelport.com/schema/air_v52_0"
  xmlns:com="http://www.travelport.com/schema/common_v52_0">

 <soapenv:Body>
  <air:AirPriceReq
    AuthorizedBy="MNM"
    TargetBranch="${TARGET_BRANCH}"
    TraceId="${traceId}"
    FareRuleType="long"
    CheckOBFees="All">

   <com:BillingPointOfSaleInfo OriginApplication="UAPI"/>

   <air:AirItinerary>
     ${segments.map(seg => `
     <air:AirSegment
        Key="${seg.key}"
        Group="${seg.group}"
        Carrier="${seg.carrier}"
        FlightNumber="${seg.flightNumber}"
        Origin="${seg.origin}"
        Destination="${seg.destination}"
        DepartureTime="${seg.departure}"
        ArrivalTime="${seg.arrival}"
        FlightTime="${seg.flightTime}"
        Distance="${seg.distance}"
        ETicketability="Yes"
        Equipment="${seg.equipment}"
        ChangeOfPlane="false"
        ParticipantLevel="Secure Sell"
        LinkAvailability="true"
        PolledAvailabilityOption="Cached status used. Polled avail exists"
        OptionalServicesIndicator="false"
        AvailabilitySource="Q"
        AvailabilityDisplayType="Fare Shop/Optimal Shop"
        ProviderCode="1G">
        ${seg.connection ? `<air:Connection/>` : ``}
     </air:AirSegment>
     `).join("")}
   </air:AirItinerary>

   <air:AirPricingModifiers ETicketability="Yes" FaresIndicator="AllFares">
   </air:AirPricingModifiers>

   ${passengers.map(p => `
     <com:SearchPassenger
        Code="${p.type}"
        ${p.age ? `Age="${p.age}"` : ``}
        ${p.pricePTCOnly ? `PricePTCOnly="true"` : ``}
        BookingTravelerRef="${p.ref}"/>
   `).join("")}

  </air:AirPriceReq>
 </soapenv:Body>
</soapenv:Envelope>`;
}




// reservation 
function xmlEscape(str = "") {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
function extractAirPricingSolutionXml(airPriceRspXml) {
  const match = airPriceRspXml.match(
    /<air:AirPricingSolution[\s\S]*?<\/air:AirPricingSolution>/
  );
  if (!match) throw new Error("AirPricingSolution not found");
  return match[0];
}


function buildAirCreateReservationXML(data, traceId) {
  const { passengers, formOfPayment, airPricingSolutionXml } = data;

  return `
<soapenv:Envelope
 xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"
 xmlns:univ="http://www.travelport.com/schema/universal_v52_0"
 xmlns:air="http://www.travelport.com/schema/air_v52_0"
 xmlns:com="http://www.travelport.com/schema/common_v52_0">

 <soapenv:Body>
  <univ:AirCreateReservationReq
    AuthorizedBy="MNM"
    TargetBranch="${TARGET_BRANCH}"
    TraceId="${traceId}"
    RetainReservation="Both">

   <com:BillingPointOfSaleInfo OriginApplication="UAPI"/>

   ${buildBookingTravelers(passengers)}

   <com:FormOfPayment Type="${formOfPayment}"/>

   ${airPricingSolutionXml}

   <com:ActionStatus Type="ACTIVE" ProviderCode="1G"/>

  </univ:AirCreateReservationReq>
 </soapenv:Body>
</soapenv:Envelope>`;
}






function buildBookingTravelers(passengers) {
  return passengers.map((p, index) => {

    const ctcm = xmlEscape(`/${p.phone}-1${p.lastName}/${p.firstName}${p.title}`);
    const ctce = xmlEscape(`/${p.email.replace("@", "//")}-1${p.lastName}/${p.firstName}${p.title}`);

    return `
<common:BookingTraveler
  Key="${p.ref}"
  TravelerType="${p.type}"
  ${p.dob ? `DOB="${p.dob}"` : ""}
  Gender="${p.gender}">

  <common:BookingTravelerName
    Prefix="${p.title}"
    First="${xmlEscape(p.firstName)}"
    Last="${xmlEscape(p.lastName)}"/>

  <common:PhoneNumber
    Type="Mobile"
    Location="DEL"
    Number="${xmlEscape(p.phone)}"/>

  <common:Email EmailID="${xmlEscape(p.email)}"/>

  ${index === 0 ? `
  <common:SSR Type="CTCM" Status="HK" FreeText="${ctcm}"/>
  <common:SSR Type="CTCE" Status="HK" FreeText="${ctce}"/>
  ` : ""}

  ${buildDocsSSR(p)}

</common:BookingTraveler>`;
  }).join("");
}






function buildDocsSSR(p) {
  if (!p.passport) return "";

  const d = p.passport;

  return `
<common:SSR
  Type="DOCS"
  Status="HK"
  FreeText="${xmlEscape(
    `P/${d.country}/${d.number}/${d.nationality}/${d.dob}/${p.gender}/${d.expiry}/${p.lastName}/${p.firstName} -1${p.lastName}/${p.firstName}${p.title}`
  )}"/>`;
}



exports.createReservation = async (req, res) => {
  try {
    const traceId = "BOOK_" + Date.now();
    const { pricingKey } = req.body;

    const airPricingSolutionXml =
      req.session.pricedSolutions?.[pricingKey];

    if (!airPricingSolutionXml) {
      return res.status(400).json({
        error: "Pricing expired. Please re-price."
      });
    }

    const xml = buildAirCreateReservationXML({
      ...req.body,
      airPricingSolutionXml
    }, traceId);

    const responseXml = await sendRequest(xml);

    res.json({
      success: true,
      traceId,
      responseXml
    });

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};







async function sendRequest(xml) {
  const auth = Buffer.from(`${USERNAME}:${PASSWORD}`).toString("base64");

  const response = await axios.post(ENDPOINT, xml, {
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      Authorization: `Basic ${auth}`
    },
    timeout: 60000
  });

  return response.data;
}
