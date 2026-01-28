const express = require('express');
const router = express.Router();
const flightCtrl = require('./flight.controller');

// ✅ ONLY flight routes here
router.post('/search', flightCtrl.flightSearch);
router.post("/price", flightCtrl.flightPrice);
router.post("/reserve",flightCtrl.createReservation)

module.exports = router;
