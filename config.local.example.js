module.exports = {
  client_id: "YOUR_STRAVA_CLIENT_ID",
  client_secret: "YOUR_STRAVA_CLIENT_SECRET",
  ADMIN_PASSWORD: "CHANGE_ME_TO_A_LONG_RANDOM_PASSPHRASE",
  // Optional: Garmin Connect Personal API key, kept on the server only.
  // garmin_personal_api_key: "YOUR_GARMIN_PERSONAL_API_KEY",
  port: 5001,
  // To authorize from another device, use the server's network address.
  // redirect_uri: "http://192.168.0.115:5001/exchange_token",
  // Map Strava gear IDs to road, hardtail, full-suspension, or another type.
  bike_types: {
    // "b1234567": "road",
    // "b2345678": "hardtail",
    // "b3456789": "full-suspension"
  }
};
