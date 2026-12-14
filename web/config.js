/* Public settings. The anon key is safe in the browser (Row Level Security protects the data).
   NEVER put the service_role key, WhatsApp token or any secret here. */
window.UF_CONFIG = {
  SUPABASE_URL: 'https://YOUR-PROJECT-REF.supabase.co',
  SUPABASE_ANON_KEY: 'YOUR-ANON-PUBLIC-KEY',
  TIMEZONE: 'Asia/Kolkata',

  // Optional features - set to false to hide / disable.
  FEATURES: {
    email: true,          // send PDF from the user's own Gmail (asks for the gmail.send permission at login)
    whatsapp: true,       // "Share on WhatsApp" click-to-chat link (no server needed)
    whatsappCloud: false, // automatic delivery via WhatsApp Business API (needs the whatsapp-cloud edge function)
    imageProxy: true      // images inside the PDF (needs the image-proxy edge function)
  },
  GOOGLE_DRIVE_IMAGES: true,   // also request drive.readonly so private Drive images can be put in the PDF
  // Optional "sync now" for Refresh buttons: deploy sheet-sync as a web app and paste its URL and the SYNC_WEBHOOK_KEY you chose.
  SYNC_URL: 'https://script.google.com/macros/s/AKfycbwHcAwIjfPtb5VCfwUWKc9sY8_67BEPOKNfTZzik5YTTAi4UNQ2cLWluQ7v8frQRn7POg/exec',
  SYNC_KEY: 'uf-9f3k2Lq8xT7vB1mZ',
  POLL_SECONDS: 30,            // fallback check for new synced data (realtime is the main path)

  report: {
    TIMEZONE: 'Asia/Kolkata',
    DEFAULT_COLUMNS: ['Order Enter Date', 'Order No', 'PO Number', 'Client Name', 'Style Code', 'Name of the Person', 'Qty', 'Color', 'Current Status'],
    CLIENT_COLUMN: /client\s*name|party/i,
    EMAIL_COLUMN: /e-?mail/i,
    PERIOD_COLUMN: /order.*date/i,
    STATUS_COLUMN: /status/i,
    IMAGE_COLUMN: /image|photo|picture/i,
    FORCE_TEXT_COLUMN: /(^|\s)(no|number|code|id)\.?$/i,
    HIDDEN_FILTERS: ['Image', 'Qty', 'Color', 'Measurement Date', 'Email ID', 'Date + 7', 'Order No', 'Dispatched Date'],
    OPTION_COLUMNS: /style\s*code|po\s*(no|number)/i,
    MAX_OPTION_VALUES: 3000,
    MAX_DROPDOWN_VALUES: 200,
    MAX_PDF_ROWS: 3000,
    MAX_PDF_IMAGES: 600
  }
};
