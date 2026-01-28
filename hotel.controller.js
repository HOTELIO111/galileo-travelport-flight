const axios = require('axios');
const xml2js = require('xml2js');

// ====== Travelport Config ======
const USERNAME = 'Universal APi/uAPI6611112177-e44dc827';
const PASSWORD = 'j/2H=3Bp4t';
const TARGET_BRANCH = 'P4914220';

const ENDPOINT =
    'https://apac.universal-api.travelport.com/B2BGateway/connect/uAPI/HotelService';

// ================= SEARCH HOTEL =================
exports.searchHotel = async (req, res) => {
    try {
        const traceId = 'HOTEL_' + Date.now();

        const xml = generateHotelSearchXml(req.body, traceId);

        const responseXml = await sendRequestAsync(xml);

        const hotels = await parseHotelSearchResponse(responseXml);

        res.json({
            traceId,
            count: hotels.length,
            hotels
        });

    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Hotel search failed' });
    }
};



function generateHotelSearchXml(m, traceId) {

    const childrenBlock =
        m.Children && m.Children > 0
            ? `
        <hot:NumberOfChildren Count="${m.Children}">
          <hot:Age>${m.ChildAge}</hot:Age>
        </hot:NumberOfChildren>`
            : ``;

    return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
  <soapenv:Body>

    <hot:HotelSearchAvailabilityReq
        xmlns:hot="http://www.travelport.com/schema/hotel_v52_0"
        xmlns:com="http://www.travelport.com/schema/common_v52_0"
        TraceId="${traceId}"
        AuthorizedBy="Travelport"
        TargetBranch="${TARGET_BRANCH}">

      <com:BillingPointOfSaleInfo OriginApplication="UAPI"/>

      <hot:HotelSearchLocation>
        <hot:HotelLocation Location="${m.CityCode}" LocationType="City"/>
      </hot:HotelSearchLocation>

      <hot:HotelSearchModifiers
          NumberOfAdults="${m.Adults}"
          NumberOfRooms="${m.Rooms}"
          AvailableHotelsOnly="true"
          ReturnAmenities="true">

        <com:PermittedProviders>
          <com:Provider Code="1G"/>
        </com:PermittedProviders>

        ${childrenBlock}

      </hot:HotelSearchModifiers>

      <hot:HotelStay>
        <hot:CheckinDate>${m.CheckIn}</hot:CheckinDate>
        <hot:CheckoutDate>${m.CheckOut}</hot:CheckoutDate>
      </hot:HotelStay>

    </hot:HotelSearchAvailabilityReq>

  </soapenv:Body>
</soapenv:Envelope>`;
}




async function sendRequestAsync(xml) {
    const auth = Buffer.from(`${USERNAME}:${PASSWORD}`).toString('base64');

    try {
        const response = await axios.post(ENDPOINT, xml, {
            headers: {
                'Content-Type': 'text/xml; charset=utf-8',
                'Authorization': `Basic ${auth}`,
                'Accept': 'text/xml'
            },
            timeout: 30000
        });

        return response.data;
    } catch (err) {
        if (err.response?.data) {
            console.error("SOAP ERROR RESPONSE:");
            console.error(err.response.data);
            return err.response.data;
        }
        throw err;
    }
}





async function parseHotelSearchResponse(xml) {
    const parsed = await xml2js.parseStringPromise(xml, {
        explicitArray: false,
        ignoreAttrs: false,
        tagNameProcessors: [name => name.replace(/^.*:/, '')]
    });

    const hotels = [];

    try {
        const rsp = parsed.Envelope.Body.HotelSearchAvailabilityRsp;
        if (!rsp || !rsp.HotelSearchResult) return hotels;

        let results = rsp.HotelSearchResult;
        if (!Array.isArray(results)) results = [results];

        for (const item of results) {
            const prop = item.HotelProperty;
            if (!prop) continue;

            const rate = item.RateInfo || {};

            hotels.push({
                HotelCode: prop.$?.HotelCode,
                Name: prop.$?.Name,
                ChainCode: prop.$?.HotelChain,
                Location: prop.$?.HotelLocation,
                VendorLocationKey: prop.$?.VendorLocationKey,
                Availability: prop.$?.Availability,
                ReserveRequirement: prop.$?.ReserveRequirement,

                Address: prop.PropertyAddress?.Address || '',

                MinPrice: rate.$?.MinimumAmount || '',
                MaxPrice: rate.$?.MaximumAmount || '',

                Amenities: prop.Amenities?.Amenity
                    ? Array.isArray(prop.Amenities.Amenity)
                        ? prop.Amenities.Amenity.map(a => a.$?.Code).join(', ')
                        : prop.Amenities.Amenity.$?.Code
                    : ''
            });
        }
    } catch (e) {
        console.error("PARSE ERROR:", e.message);
    }

    return hotels;
}




// ================= HOTEL DETAILS =================
exports.hotelDetails = async (req, res) => {
    try {
        const model = req.body; // ✅ FULL OBJECT

        // ================= DATE VALIDATION =================
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const checkIn = new Date(model.CheckIn);
        const checkOut = new Date(model.CheckOut);

        if (isNaN(checkIn) || isNaN(checkOut)) {
            return res.status(400).json({
                error: 'Invalid CheckIn / CheckOut date format'
            });
        }

        if (checkIn < today) {
            return res.status(400).json({
                error: 'Check-in date cannot be in the past'
            });
        }

        if (checkOut <= checkIn) {
            return res.status(400).json({
                error: 'Check-out date must be after check-in date'
            });
        }
        // ===================================================

        const traceId = 'HOTEL_DETAILS_' + Date.now();

        const requestXml = generateHotelDetailsXml(model, traceId);

        console.log('========== HOTEL DETAILS REQUEST XML ==========');
        console.log(requestXml);

        const responseXml = await sendRequestAsync(requestXml);

        console.log('========== HOTEL DETAILS RAW XML ==========');
        console.log(responseXml);

        // 🔴 Handle SOAP FAULT cleanly
        if (responseXml.includes('<SOAP:Fault')) {
            return res.status(400).json({
                traceId,
                error: 'Travelport returned a business/system fault',
                raw: responseXml
            });
        }

        const details = await parseHotelDetailsResponse(responseXml);

        res.json({
            success: true,
            traceId,
            details
        });

    } catch (err) {
        console.error('HOTEL DETAILS ERROR:', err.message);
        res.status(500).json({
            error: 'Hotel details failed',
            message: err.message
        });
    }
};



function generateHotelDetailsXml(m, traceId) {

    const childrenBlock =
        m.Children && m.Children > 0
            ? `
        <hotel:NumberOfChildren Count="${m.Children}">
          <hotel:Age>${m.ChildAge}</hotel:Age>
        </hotel:NumberOfChildren>`
            : ``;

    return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
  <soapenv:Body>

    <hotel:HotelDetailsReq
        xmlns:hotel="http://www.travelport.com/schema/hotel_v52_0"
        xmlns:com="http://www.travelport.com/schema/common_v52_0"
        TraceId="${traceId}"
        AuthorizedBy="Travelport"
        TargetBranch="${TARGET_BRANCH}">

      <com:BillingPointOfSaleInfo OriginApplication="UAPI"/>

      <!-- PROPERTY FROM SEARCH RESPONSE -->
      <hotel:HotelProperty
          HotelCode="${m.HotelCode}"
          HotelChain="${m.HotelChain}"
          HotelLocation="${m.Location}"
          VendorLocationKey="${m.VendorLocationKey}" />

      <!-- MODIFIERS -->
      <hotel:HotelDetailsModifiers
          RateRuleDetail="Complete"
          NumberOfAdults="${m.Adults}"
          NumberOfRooms="${m.Rooms}">

        <com:PermittedProviders>
          <com:Provider Code="1G"/>
        </com:PermittedProviders>

        <hotel:HotelStay>
          <hotel:CheckinDate>${m.CheckIn}</hotel:CheckinDate>
          <hotel:CheckoutDate>${m.CheckOut}</hotel:CheckoutDate>
        </hotel:HotelStay>

        ${childrenBlock}

      </hotel:HotelDetailsModifiers>

    </hotel:HotelDetailsReq>

  </soapenv:Body>
</soapenv:Envelope>`;
}





async function parseHotelDetailsResponse(xml) {
    const parsed = await xml2js.parseStringPromise(xml, {
        explicitArray: false,
        ignoreAttrs: false,
        tagNameProcessors: [name => name.replace(/^.*:/, '')]
    });

    try {
        const body = parsed.Envelope.Body;
        const rsp = body.HotelDetailsRsp;
        const details = rsp.RequestedHotelDetails;

        const prop = details.HotelProperty || {};

        // ===== PHONE FIX =====
        const phones = details.PhoneNumber
            ? (Array.isArray(details.PhoneNumber)
                ? details.PhoneNumber
                : [details.PhoneNumber])
            : [];

        const phoneText = phones
            .map(p => `${p.$?.Type}: ${p.$?.Number}`)
            .join(', ');

        // ===== BASIC HOTEL INFO =====
        const hotel = {
            HotelCode: prop.$?.HotelCode || '',
            Name: prop.$?.Name || '',
            ChainCode: prop.$?.HotelChain || '',
            Location: prop.$?.HotelLocation || '',
            Address: prop.PropertyAddress?.Address
                ? (Array.isArray(prop.PropertyAddress.Address)
                    ? prop.PropertyAddress.Address.join(', ')
                    : prop.PropertyAddress.Address)
                : '',
            Phone: phoneText
        };

        // ===== CHECK-IN / CHECK-OUT TIMES =====
        const items = Array.isArray(details.HotelDetailItem)
            ? details.HotelDetailItem
            : [details.HotelDetailItem];

        items.forEach(i => {
            if (i?.$?.Name === 'CheckInTime') hotel.CheckInTime = i.Text;
            if (i?.$?.Name === 'CheckOutTime') hotel.CheckOutTime = i.Text;
        });

        // ===== ROOM RATES =====
        const rates = details.HotelRateDetail
            ? (Array.isArray(details.HotelRateDetail)
                ? details.HotelRateDetail
                : [details.HotelRateDetail])
            : [];

        hotel.RoomTypes = rates.map(r => ({
            RatePlanType: r.$?.RatePlanType,
            Total: r.$?.Total,
            Base: r.$?.Base,
            CancelDeadline: r.CancelInfo?.$?.CancelDeadline || '',
            Refundable: r.CancelInfo?.$?.NonRefundableStayIndicator === 'false',
            RoomDescription: (() => {
                const desc = r.RoomRateDescription;
                if (!desc) return '';
                const texts = Array.isArray(desc)
                    ? desc.flatMap(d => d.Text || [])
                    : desc.Text || [];
                return Array.isArray(texts) ? texts.join(' ') : texts;
            })()
        }));

        return hotel;

    } catch (err) {
        console.error('DETAIL PARSE ERROR:', err.message);
        return {};
    }
}



// ================= HOTEL RULES =================


exports.hotelRules = async (req, res) => {
    try {
        const model = req.body || {};
        if (!model.RatePlanType || !model.Base || !model.HotelCode || !model.HotelChain || !model.VendorLocationKey) {
            return res.status(400).json({
                error: 'Missing mandatory hotel rule parameters'
            });
        }


        const traceId = 'HOTEL_RULES_' + Date.now();

        const requestXml = generateHotelRulesXml(model, traceId);

        console.log('========== HOTEL RULES REQUEST XML ==========');
        console.log(requestXml);

        const responseXml = await sendRequestAsync(requestXml);

        console.log('========== HOTEL RULES RAW XML ==========');
        console.log(responseXml);

        if (responseXml.includes('<SOAP:Fault')) {
            return res.status(400).json({
                traceId,
                error: 'Travelport returned fault',
                raw: responseXml
            });
        }

        const rules = await parseHotelRulesResponse(responseXml);

        res.json({
            success: true,
            traceId,
            rulesRaw: rules,
            structured: normalizeRules(rules)
        });

    } catch (err) {
        console.error('HOTEL RULES ERROR:', err.message);
        res.status(500).json({ error: err.message });
    }
};

function normalizeText(value) {
    if (!value) return '';

    // Case 1: array of strings
    if (Array.isArray(value)) {
        return value
            .map(v => normalizeText(v))
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    // Case 2: object { _: "text" }
    if (typeof value === 'object') {
        if (value._) return String(value._).trim();
        return '';
    }

    // Case 3: normal string
    if (typeof value === 'string') {
        return value.trim();
    }

    return '';
}

function normalizeRules(rules) {
    const result = {
        cancellation: null,
        guarantee: null,
        checkTime: null,
        policies: [],
        description: []
    };

    for (const r of rules) {
        switch (r.category) {
            case 'CANCELLATION':
                result.cancellation = {
                    deadline: r.cancellationDeadline,
                    penaltyAmount: r.penaltyAmount,
                    refundable: r.refundable
                };
                break;

            case 'GUARANTEE':
                result.guarantee = {
                    required: r.guaranteeRequired
                };
                break;

            case 'CHECK_TIME':
                result.checkTime = {
                    checkIn: r.checkInTime,
                    checkOut: r.checkOutTime
                };
                break;

            default:
                if (r.rawText?.length > 10) {
                    result.policies.push(r.rawText);
                }
        }
    }

    return result;
}



function generateHotelRulesXml(m = {}, traceId) {

    const childrenCount = Number(m.Children || 0);

    const childrenBlock =
        childrenCount > 0
            ? `
        <hotel:NumberOfChildren Count="${childrenCount}">
          <hotel:Age>${m.ChildAge || 10}</hotel:Age>
        </hotel:NumberOfChildren>`
            : ``;

    const addressBlock = m.Address
        ? `
        <hotel:PropertyAddress>
          <hotel:Address>${m.Address}</hotel:Address>
        </hotel:PropertyAddress>`
        : ``;

    return `<?xml version="1.0" encoding="utf-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
  <soapenv:Header/>
  <soapenv:Body>

    <hotel:HotelRulesReq
        xmlns:hotel="http://www.travelport.com/schema/hotel_v52_0"
        xmlns:com="http://www.travelport.com/schema/common_v52_0"
        TraceId="${traceId}"
        AuthorizedBy="Travelport"
        TargetBranch="${TARGET_BRANCH}">

      <com:BillingPointOfSaleInfo OriginApplication="UAPI"/>

      <hotel:HotelRulesLookup
          RatePlanType="${m.RatePlanType}"
          Base="${m.Base}">

        <hotel:HotelProperty
            HotelChain="${m.HotelChain}"
            HotelCode="${m.HotelCode}"
            HotelLocation="${m.HotelLocation}"
            Name="${m.HotelName || ''}"
            VendorLocationKey="${m.VendorLocationKey}"
            ReserveRequirement="Guarantee"
            ParticipationLevel="2"
            Availability="Available">

          ${addressBlock}

        </hotel:HotelProperty>

        <hotel:HotelStay>
          <hotel:CheckinDate>${m.CheckIn}</hotel:CheckinDate>
          <hotel:CheckoutDate>${m.CheckOut}</hotel:CheckoutDate>
        </hotel:HotelStay>

        <hotel:HotelRulesModifiers
            NumberOfAdults="${m.Adults || 1}"
            NumberOfRooms="${m.Rooms || 1}">
          ${childrenBlock}
        </hotel:HotelRulesModifiers>

      </hotel:HotelRulesLookup>

    </hotel:HotelRulesReq>

  </soapenv:Body>
</soapenv:Envelope>`;
}



function parseHotelRulesResponse(xml) {
    return xml2js.parseStringPromise(xml, {
        explicitArray: false,
        ignoreAttrs: false,
        tagNameProcessors: [n => n.replace(/^.*:/, '')]
    }).then(data => {
        const body = data.Envelope.Body;
        const rsp = body.HotelRulesRsp;

        const items = rsp.HotelRuleItem
            ? (Array.isArray(rsp.HotelRuleItem)
                ? rsp.HotelRuleItem
                : [rsp.HotelRuleItem])
            : [];

        const rules = [];

        for (const item of items) {
            const text = normalizeText(item.Text);

            const rule = {
                rawText: text,
                category: 'GENERAL',
                refundable: true,
                cancellationDeadline: null,
                penaltyAmount: null,
                guaranteeRequired: false,
                checkInTime: null,
                checkOutTime: null
            };

            // ---- Cancellation ----
            if (/CXL|CANCEL/i.test(text)) {
                rule.category = 'CANCELLATION';

                const deadlineMatch = text.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
                if (deadlineMatch) rule.cancellationDeadline = deadlineMatch[0];

                const penaltyMatch = text.match(/PENALTY\s+AMOUNT\s+([\d.]+)/i);
                if (penaltyMatch) rule.penaltyAmount = penaltyMatch[1];

                if (/FORFEIT|NON.?REFUND/i.test(text)) {
                    rule.refundable = false;
                }
            }

            // ---- Guarantee ----
            if (/GUARANTEE/i.test(text)) {
                rule.category = 'GUARANTEE';
                rule.guaranteeRequired = true;
            }

            // ---- Check-in / Check-out ----
            if (/CHECK IN|CHECK OUT/i.test(text)) {
                rule.category = 'CHECK_TIME';

                const inMatch = text.match(/CHECK IN[:\s]*([0-9]{3,4})/i);
                const outMatch = text.match(/CHECK OUT[:\s]*([0-9]{3,4})/i);

                if (inMatch) rule.checkInTime = inMatch[1];
                if (outMatch) rule.checkOutTime = outMatch[1];
            }

            rules.push(rule);
        }

        return rules;
    });
}

// =========hotel booking=======



function buildTravellersXml(passengers = []) {
    let xml = '';

    passengers.forEach((p, index) => {
        const key = `PAX${index}`;

        xml += `
<com:BookingTraveler Key="${key}" TravelerType="${p.type}" Age="${p.age || ''}">
    <com:BookingTravelerName First="${p.firstName}" Last="${p.lastName}" />
`;

        if (p.phone) {
    xml += `
    <com:PhoneNumber
        Number="${p.phone}"
        Type="Home" />`;
}


        if (p.email) {
            xml += `
    <com:Email EmailID="${p.email}" Type="Home" />`;
        }

        xml += `
</com:BookingTraveler>
`;
    });

    return xml;
}


exports.hotelCreateReservation = async (req, res) => {
    try {
        const model = req.body;

        const traceId = 'HOTEL_BOOK_' + Date.now();

        const xml = generateHotelCreateReservationXml(model, traceId);

        console.log('========== HOTEL CREATE REQUEST ==========');
        console.log(xml);

        const responseXml = await sendRequestAsync(xml);

        console.log('========== HOTEL CREATE RESPONSE ==========');
        console.log(responseXml);

        if (responseXml.includes('<SOAP:Fault')) {
            return res.status(400).json({
                success: false,
                traceId,
                error: 'Travelport booking failed',
                raw: responseXml
            });
        }

        const result = await parseHotelCreateResponse(responseXml);

        res.json({
            success: true,
            traceId,
            booking: result
        });

    } catch (err) {
        console.error('BOOKING ERROR:', err);
        res.status(500).json({ error: err.message });
    }
};


function generateHotelCreateReservationXml(model, traceId) {

    if (!model.hotelCode || !model.hotelChain || !model.vendorLocationKey) {
        throw new Error('Missing hotel identifiers');
    }

    if (!model.rate || !model.rate.ratePlanType || !model.rate.total) {
        throw new Error('Missing rate information');
    }

    const travellersXml = buildTravellersXml(model.passengers || []);

    const rateByDateXml = (model.rate.byDate || []).map(d => `
        <hotel:HotelRateByDate
            EffectiveDate="${d.from}"
            ExpireDate="${d.to}"
            Base="${d.base}"/>`
    ).join('');

    return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
  <soapenv:Body>

    <univ:HotelCreateReservationReq
        xmlns:univ="http://www.travelport.com/schema/universal_v52_0"
        xmlns:hotel="http://www.travelport.com/schema/hotel_v52_0"
        xmlns:com="http://www.travelport.com/schema/common_v52_0"
        AuthorizedBy="Travelport"
        TargetBranch="P4914220"
        ProviderCode="1G"
        UserAcceptance="true"
        MandatoryRateMatch="true"
        RetrieveProviderReservationDetails="true"
        TraceId="${traceId}">

      <com:BillingPointOfSaleInfo OriginApplication="UAPI"/>

      <!-- ===== TRAVELLERS ===== -->
      ${travellersXml}

      <!-- ===== RATE DETAIL ===== -->
      <hotel:HotelRateDetail
          RatePlanType="${model.rate.ratePlanType}"
          BookingTravelerRef="PAX0"
          Total="${model.rate.total}"
          RateGuaranteed="true">

        ${rateByDateXml}

        <hotel:GuaranteeInfo GuaranteeType="Guarantee"/>
      </hotel:HotelRateDetail>

      <!-- ===== HOTEL PROPERTY ===== -->
      <hotel:HotelProperty
          HotelChain="${model.hotelChain}"
          HotelCode="${model.hotelCode}"
          HotelLocation="${model.hotelLocation}"
          Name="${model.hotelName || ''}"
          VendorLocationKey="${model.vendorLocationKey}"
          ReserveRequirement="Guarantee"
          ParticipationLevel="2"
          Availability="Available"/>

      <!-- ===== STAY ===== -->
      <hotel:HotelStay>
        <hotel:CheckinDate>${model.checkIn}</hotel:CheckinDate>
        <hotel:CheckoutDate>${model.checkOut}</hotel:CheckoutDate>
      </hotel:HotelStay>

      <!-- ===== PAYMENT ===== -->
      <com:Guarantee Type="${model.guarantee.type}">
        <com:CreditCard
            Type="${model.guarantee.cardType}"
            Number="${model.guarantee.cardNumber}"
            ExpDate="${model.guarantee.expiry}"
            CVV="${model.guarantee.cvv}"
            Name="${model.guarantee.cardHolder}"
            BankCountryCode="${model.guarantee.bankCountry}"/>
      </com:Guarantee>

      <!-- ===== GUEST INFO ===== -->
      <hotel:GuestInformation NumberOfRooms="${model.rooms}">
        <hotel:NumberOfAdults>${model.adults}</hotel:NumberOfAdults>
      </hotel:GuestInformation>

    </univ:HotelCreateReservationReq>

  </soapenv:Body>
</soapenv:Envelope>`;
}



async function parseHotelCreateResponse(xml) {
    const parsed = await xml2js.parseStringPromise(xml, {
        explicitArray: false,
        ignoreAttrs: false,
        tagNameProcessors: [n => n.replace(/^.*:/, '')]
    });

    const body = parsed.Envelope.Body;
    const rsp = body.HotelCreateReservationRsp;

    const record = rsp.UniversalRecord;

    return {
        locatorCode: record?.$?.LocatorCode || null,
        providerCode: record?.$?.ProviderCode || null,
        version: record?.$?.Version || null,
        status: 'CONFIRMED',
        raw: record
    };
}


