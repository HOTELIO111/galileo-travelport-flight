const express = require('express');
const router = express.Router();
const hotelCtrl = require('./hotel.controller');
 

router.post('/search', hotelCtrl.searchHotel);
router.post('/details', hotelCtrl.hotelDetails);
router.post('/rules', hotelCtrl.hotelRules);
router.post("/book",hotelCtrl.hotelCreateReservation)



module.exports = router;
