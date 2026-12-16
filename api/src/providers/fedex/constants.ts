export const FEDEX_CARRIER_ID = '30179428-b311-4873-8d08-382901c581d8'

export const FEDEX_TIMEOUT_MS = 30_000

export const FEDEX_OAUTH_TOKEN_PATH = '/oauth/token'
export const FEDEX_ADDRESS_VALIDATION_PATH = '/address/v1/addresses/resolve'
export const FEDEX_RATE_QUOTES_PATH = '/rate/v1/comprehensiverates/quotes'
export const FEDEX_CREATE_SHIPMENT_PATH = '/ship/v1/shipments'
export const FEDEX_CANCEL_SHIPMENT_PATH = '/ship/v1/shipments/cancel'
export const FEDEX_PICKUP_AVAILABILITY_PATH = '/pickup/v1/pickups/availabilities'
export const FEDEX_CREATE_PICKUP_PATH = '/pickup/v1/pickups'
export const FEDEX_CANCEL_PICKUP_PATH = '/pickup/v1/pickups/cancel'
export const FEDEX_LOCATIONS_PATH = '/location/v1/locations'
export const FEDEX_TRACKING_PATH = '/track/v1/trackingnumbers'

export const DORADO_ADDRESS = {
  streetLines: [process.env.FEDEX_RETURN_ADDRESS_LINE_1, process.env.FEDEX_RETURN_ADDRESS_LINE_2],
  city: process.env.FEDEX_RETURN_CITY,
  stateOrProvinceCode: process.env.FEDEX_RETURN_STATE,
  postalCode: process.env.FEDEX_RETURN_ZIP,
  countryCode: process.env.FEDEX_RETURN_COUNTRY,
}

export const DORADO_CONTACT = {
  personName: process.env.FEDEX_DORADO_NAME,
  phoneNumber: process.env.FEDEX_DORADO_PHONE_NUMBER,
}

export const DEFAULT_EMAIL_NOTIFICATION_DETAIL = {
  aggregationType: 'PER_SHIPMENT',
  emailNotificationRecipients: [
    {
      name: 'Dorado Shipping',
      emailNotificationRecipientType: 'RECIPIENT',
      emailAddress: 'shipping@doradometals.com',
      notificationFormatType: 'HTML',
      notificationType: 'EMAIL',
      locale: 'en_US',
      notificationEventType: [
        'ON_SHIPMENT',
        'ON_EXCEPTION',
        'ON_ESTIMATED_DELIVERY',
        'ON_DELIVERY',
      ],
    },
  ],
}

export const FEDEX_TRACKING_STATUS_MAP = {
  OC: 'Label Created',
  DO: 'Dropped Off',
  LC: 'Return Label Cancelled',
  DS: 'Vehicle Dispatched',
  PD: 'Pickup Delayed',
  CA: 'Cancelled',
  PU: 'Picked Up',
  US: 'Delivery Updated',
  RD: 'Return Label Expired',
  IP: 'In Fedex Possession',
  HP: 'Delivered',
  RG: 'Return Label Expiring Soon',
  RP: 'Return Label Sent',
  RS: 'Returning to Shipper',

  AR: 'Arrived',
  AF: 'In Transit',
  AC: 'At Canada Post',
  IT: 'In Transit',
  OX: 'Information Sent To USPS',
  PM: 'In Progress',
  DP: 'In Transit',
  DR: 'Vehicle Unused',
  CP: 'Clearance',
  EA: 'Export Approved',
  IN: 'On Demand Care Complete',
  MD: 'Manifest',
  TR: 'Enroute to Delivery',
  CC: 'International Release',
  RC: 'Delivery Option Cancelled',
  CH: 'Location Changed',

  OD: 'Out for Delivery',
  DL: 'Delivered',

  DD: 'Delivery Delayed',
  DE: 'Delivery Exception',
  SE: 'Shipment Exception',
  CD: 'Clearance Delay',

  AE: 'In Transit',
  AO: 'In Transit',
  DY: 'Delivery Updated',

  RR: 'Delivery Option Requested',
  RM: 'Delivery Option Updated',
  HA: 'Hold at Location Accepted',
  RT: 'Return Requested',
  RA: 'Address Change Requested',
  PR: 'Address Changed',
  AS: 'Address Corrected',
}
