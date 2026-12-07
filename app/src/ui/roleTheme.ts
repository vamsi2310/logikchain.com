import type { Locale } from "@/i18n/strings";
import type { UserRole } from "@/types/domain";

export interface RoleThemeConfig {
  role: UserRole;
  taskTitle: string;
  shortLabel: string;
  modeLabel: string;
  actionLabel: string;
  simpleDesc: string;
  personaTag: string;
  image: string;
  accentHex: string;
  pageBgClass: string;
  headerBgClass: string;
  borderClass: string;
  pillClass: string;
  tintBadgeClass: string;
  cardSurfaceClass: string;
  voiceCue: Record<Locale, string>;
}

export const ROLE_THEMES: Record<UserRole, RoleThemeConfig> = {
  buyer: {
    role: "buyer",
    taskTitle: "Buy Daily Goods",
    shortLabel: "Buyer",
    modeLabel: "Buyer Mode",
    actionLabel: "Shop for My Home",
    simpleDesc: "Order rice, cooking oil, and groceries from today's truck. Pick up at your village shop.",
    personaTag: "Buyer",
    image: "/images/roles/buyer.svg",
    accentHex: "#166534",
    pageBgClass: "bg-[#F3FAF5]",
    headerBgClass: "bg-[#ECFDF3]",
    borderClass: "border-[#BBF7D0]",
    pillClass: "bg-[#166534] text-white border-[#166534]",
    tintBadgeClass: "bg-[#ECFDF3] text-[#166534] border-[#BBF7D0]",
    cardSurfaceClass: "border-[#BBF7D0] bg-[#ECFDF3]/55 hover:border-[#166534]",
    voiceCue: {
      en: "Buyer mode. You can order rice, oil, and home items from your village truck.",
      te: "కొనుగోలుదారు మోడ్. మీ గ్రామ ట్రక్ నుండి సరుకులు ఆర్డర్ చేయండి.",
      hi: "खरीदार मोड। अपने गाँव के ट्रक से रोज़मर्रा का सामान ऑर्डर करें।",
      kn: "ಖರೀದಿದಾರ ಮೋಡ್. ನಿಮ್ಮ ಗ್ರಾಮದ ಟ್ರಕ್‌ನಿಂದ ದಿನಸಿ ಆರ್ಡರ್ ಮಾಡಿ.",
      ta: "வாங்குபவர் பயன்முறை. உங்கள் கிராம டிரக்கிலிருந்து பொருட்களை ஆர்டர் செய்யுங்கள்.",
      mr: "खरेदीदार मोड. तुमच्या गावातील ट्रकवरून किराणा माल ऑर्डर करा.",
    },
  },
  merchant: {
    role: "merchant",
    taskTitle: "Run My Village Shop",
    shortLabel: "PUDO Merchant",
    modeLabel: "Shopkeeper Mode",
    actionLabel: "Open Shop Counter",
    simpleDesc: "Give customer bags with a 6-digit code and restock your store on 14-day credit.",
    personaTag: "PUDO Merchant",
    image: "/images/roles/merchant.svg",
    accentHex: "#B45309",
    pageBgClass: "bg-[#FFFDF4]",
    headerBgClass: "bg-[#FEF3C7]",
    borderClass: "border-[#FDE68A]",
    pillClass: "bg-[#B45309] text-white border-[#B45309]",
    tintBadgeClass: "bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]",
    cardSurfaceClass: "border-[#FDE68A] bg-[#FFFBEB]/75 hover:border-[#B45309]",
    voiceCue: {
      en: "Shopkeeper mode. Hand over customer bags and restock your shop on credit.",
      te: "షాప్ యజమాని మోడ్. కస్టమర్ బ్యాగులు ఇచ్చి షాప్ సరుకు నింపుకోండి.",
      hi: "दुकानदार मोड। ग्राहकों को सामान दें और उधार पर दुकान का स्टॉक मँगवाएँ।",
      kn: "ಅಂಗಡಿ ಮಾಲೀಕರ ಮೋಡ್. ಗ್ರಾಹಕರಿಗೆ ಪಾರ್ಸೆಲ್ ನೀಡಿ ಮತ್ತು ಸಾಲದಲ್ಲಿ ಸ್ಟಾಕ್ ತರಿಸಿ.",
      ta: "கடைக்காரர் பயன்முறை. வாடிக்கையாளர் பைகளை கொடுத்து கடை சரக்கை நிரப்புங்கள்.",
      mr: "दुकानदार मोड. ग्राहकांना पिशव्या द्या आणि उधारीवर दुकानाचा माल भरा.",
    },
  },
  vehicle: {
    role: "vehicle",
    taskTitle: "Drive Delivery Truck",
    shortLabel: "Fleet Driver",
    modeLabel: "Driver Mode",
    actionLabel: "See My Truck Trips",
    simpleDesc: "Check your village stops, record cash collected safely, and claim your trip pay.",
    personaTag: "Fleet Driver",
    image: "/images/roles/driver.svg",
    accentHex: "#0369A1",
    pageBgClass: "bg-[#F3F8FE]",
    headerBgClass: "bg-[#E0F2FE]",
    borderClass: "border-[#BAE6FD]",
    pillClass: "bg-[#0369A1] text-white border-[#0369A1]",
    tintBadgeClass: "bg-[#E0F2FE] text-[#075985] border-[#BAE6FD]",
    cardSurfaceClass: "border-[#BAE6FD] bg-[#F0F9FF]/75 hover:border-[#0369A1]",
    voiceCue: {
      en: "Driver mode. Check your village route, cash collected, and trip payouts.",
      te: "డ్రైవర్ మోడ్. మీ గ్రామ రూట్, నగదు లెక్క మరియు ట్రిప్ పేమెంట్ చూడండి.",
      hi: "ड्राइवर मोड। अपना गाँव रूट, नकद हिसाब और ट्रिप भुगतान देखें।",
      kn: "ಚಾಲಕ ಮೋಡ್. ನಿಮ್ಮ ಗ್ರಾಮದ ಮಾರ್ಗ, ನಗದು ಮತ್ತು ಟ್ರಿಪ್ ಪಾವತಿ ನೋಡಿ.",
      ta: "ஓட்டுநர் பயன்முறை. உங்கள் கிராம வழித்தடம், பணம் மற்றும் பயண ஊதியத்தைப் பாருங்கள்.",
      mr: "ड्रायव्हर मोड. तुमचा गावाचा मार्ग, रोख रक्कम आणि ट्रिप पेमेंट पहा.",
    },
  },
  supplier: {
    role: "supplier",
    taskTitle: "Send Wholesale Stock",
    shortLabel: "Regional Supplier",
    modeLabel: "Supplier Mode",
    actionLabel: "Open Hub & Trucks",
    simpleDesc: "Load trucks for village routes, set shop credit limits, and check daily collections.",
    personaTag: "Regional Supplier",
    image: "/images/roles/supplier.svg",
    accentHex: "#0F766E",
    pageBgClass: "bg-[#F1FBF9]",
    headerBgClass: "bg-[#CCFBF1]",
    borderClass: "border-[#99F6E4]",
    pillClass: "bg-[#0F766E] text-white border-[#0F766E]",
    tintBadgeClass: "bg-[#CCFBF1] text-[#115E59] border-[#99F6E4]",
    cardSurfaceClass: "border-[#99F6E4] bg-[#F0FDFA]/75 hover:border-[#0F766E]",
    voiceCue: {
      en: "Supplier mode. Manage wholesale stock, village trucks, and shop credit.",
      te: "సప్లయర్ మోడ్. హోల్‌సేల్ సరుకు, ట్రక్ ట్రిప్స్ మరియు షాప్ క్రెడిట్ నిర్వహించండి.",
      hi: "सप्लायर मोड। थोक स्टॉक, गाँव ट्रक और दुकान क्रेडिट संभालें।",
      kn: "ಪೂರೈಕೆದಾರ ಮೋಡ್. ಸಗಟು ಸ್ಟಾಕ್, ಟ್ರಕ್ ಮತ್ತು ಅಂಗಡಿ ಕ್ರೆಡಿಟ್ ನಿರ್ವಹಿಸಿ.",
      ta: "விநியோகஸ்தர் பயன்முறை. மொத்த சரக்கு, டிரக் மற்றும் கடை கடனை நிர்வகிக்கவும்.",
      mr: "पुरवठादार मोड. घाऊक माल, ट्रक फेऱ्या आणि दुकान उधारी व्यवस्थापित करा.",
    },
  },
  support: {
    role: "support",
    taskTitle: "Support & Help Desk",
    shortLabel: "Support Ops",
    modeLabel: "Support Ops",
    actionLabel: "Open Help Desk",
    simpleDesc: "Approve new shops or villages, solve cash mismatches, and assist callers quickly.",
    personaTag: "Support Ops",
    image: "/images/roles/helper.svg",
    accentHex: "#6D28D9",
    pageBgClass: "bg-[#F8F5FF]",
    headerBgClass: "bg-[#EDE9FE]",
    borderClass: "border-[#DDD6FE]",
    pillClass: "bg-[#6D28D9] text-white border-[#6D28D9]",
    tintBadgeClass: "bg-[#EDE9FE] text-[#5B21B6] border-[#DDD6FE]",
    cardSurfaceClass: "border-[#DDD6FE] bg-[#F5F3FF]/75 hover:border-[#6D28D9]",
    voiceCue: {
      en: "Support desk mode. Assist users, check cash records, and approve village requests.",
      te: "సహాయ కేంద్రం మోడ్. వినియోగదారులకు సహాయం చేయండి మరియు అభ్యర్థనలను ఆమోదించండి.",
      hi: "सहायता डेस्क मोड। उपयोगकर्ताओं की मदद करें और अनुरोध स्वीकृत करें।",
      kn: "ಸಹಾಯ ಕೇಂದ್ರ ಮೋಡ್. ಬಳಕೆದಾರರಿಗೆ ಸಹಾಯ ಮಾಡಿ ಮತ್ತು ವಿನಂತಿಗಳನ್ನು ಅನುಮೋದಿಸಿ.",
      ta: "உதவி மையப் பயன்முறை. பயனர்களுக்கு உதவி கோரிக்கைகளை அங்கீகரிக்கவும்.",
      mr: "मदत केंद्र मोड. वापरकर्त्यांना मदत करा आणि विनंत्या मंजूर करा.",
    },
  },
};

export const PRIMARY_TASK_ROLES: UserRole[] = ["buyer", "merchant", "vehicle", "supplier"];
export const ALL_SWITCH_ROLES: UserRole[] = ["buyer", "merchant", "vehicle", "supplier", "support"];
