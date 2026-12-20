import { registerTranslations } from './i18n';

/** Hindi (हिंदी). Keys are the English UI strings. */
registerTranslations('hi', {
  // sign in
  'Warm blankets to night shelters, tonight.': 'आज रात, रैन बसेरों तक गरम कंबल।',
  'Your name': 'आपका नाम',
  'Start volunteering': 'सेवा शुरू करें',
  'Local demo sign-in. The deployed app uses Amazon Cognito.': 'लोकल डेमो साइन-इन। लाइव ऐप में Amazon Cognito से लॉगिन होता है।',

  // top bar / nav / footer
  Connection: 'कनेक्शन',
  Online: 'ऑनलाइन',
  Offline: 'ऑफ़लाइन',
  Flaky: 'कमज़ोर नेटवर्क',
  'Pick up': 'पिकअप',
  Shelters: 'रैन बसेरे',
  'My runs': 'मेरी डिलीवरी',
  'Loading…': 'लोड हो रहा है…',
  'Cannot reach the server. Retrying…': 'सर्वर से जुड़ नहीं पा रहे। फिर कोशिश कर रहे हैं…',
  'Signed in as {name}': '{name} के रूप में साइन इन',
  'Sign out': 'साइन आउट',
  'Simulate bad network': 'कमज़ोर नेटवर्क की नकल करें',

  // items
  'Adult blanket': 'बड़ों का कंबल',
  "Kids' blanket": 'बच्चों का कंबल',
  'Adult jacket': 'बड़ों की जैकेट',
  "Kids' jacket": 'बच्चों की जैकेट',
  'age 4–7': '4–7 साल',
  'age 8–12': '8–12 साल',
  '{m}m': '{m} मिनट',
  '{h}h': '{h} घंटे',
  '{h}h {m}m': '{h} घंटे {m} मिनट',

  // pick up
  '{n} items ready': '{n} सामान तैयार',
  'Nothing left to claim here right now.': 'अभी यहाँ लेने के लिए कुछ नहीं बचा।',
  Claim: 'बुक करें',

  // shelters
  '{n} people': '{n} लोग',
  'All needs met for tonight.': 'आज रात की सभी ज़रूरतें पूरी हो गईं।',
  '{n} delivered': '{n} पहुँचाए',
  'waiting {t}': '{t} से इंतज़ार',

  // my runs
  'No active runs. Claim a bundle from the Pick up tab.': 'अभी कोई डिलीवरी नहीं। "पिकअप" टैब से कोई बंडल बुक करें।',
  'Earlier runs': 'पिछली डिलीवरी',
  CLAIMED: 'बुक',
  PICKED_UP: 'रास्ते में',
  DELIVERED: 'पहुँचाया',
  RELEASED: 'छोड़ा',
  EXPIRED: 'समय खत्म',
  'Claimed — go pick it up': 'बुक हो गया — जाकर उठाइए',
  'On the road': 'रास्ते में',
  'from {place}': '{place} से',
  'Claim expires': 'बुकिंग की समय-सीमा',
  Expired: 'समय खत्म',
  'Deliver to': 'कहाँ पहुँचाना है',
  'needs {n}': '{n} चाहिए',
  'Picked up': 'उठाया',
  'I picked it up': 'मैंने उठा लिया',
  Cancel: 'रद्द करें',
  Delivered: 'पहुँचा दिया',
  'Sync status': 'सिंक की स्थिति',
  'Retry now': 'अभी भेजें',
  Clear: 'साफ़ करें',
  'Every action keeps the same key on every retry, so nothing is ever counted twice.':
    'हर काम हर बार एक ही कुंजी से भेजा जाता है, इसलिए कुछ भी दो बार नहीं गिना जाता।',

  // status chips + outbox messages
  'Sending…': 'भेज रहे हैं…',
  'Retrying… (try {n})': 'फिर भेज रहे हैं… (प्रयास {n})',
  Confirmed: 'पक्का',
  'Confirmed (already saved)': 'पक्का (पहले ही सेव था)',
  Failed: 'नहीं हुआ',
  'Offline — will send when you are back online': 'ऑफ़लाइन — नेटवर्क आते ही भेज देंगे',
  'Simulated drop: request never reached the server': 'नकली रुकावट: अनुरोध सर्वर तक नहीं पहुँचा',
  'Simulated drop: server processed it but the reply was lost': 'नकली रुकावट: सर्वर ने काम कर दिया, पर जवाब रास्ते में खो गया',
  ALREADY_CLAIMED: 'पहले ही बुक हो चुका',

  // claim failures
  'Someone got there first': 'किसी और ने पहले बुक कर लिया',
  'That did not go through': 'यह नहीं हो पाया',
  'Another volunteer claimed this bundle a moment before you.': 'एक दूसरे स्वयंसेवक ने यह बंडल आपसे एक पल पहले बुक कर लिया।',
  'This bundle changed since you loaded the page.': 'पेज खुलने के बाद यह बंडल बदल गया।',
  'This bundle no longer exists.': 'यह बंडल अब मौजूद नहीं है।',
  'Request failed': 'अनुरोध असफल रहा',
  'Nearest bundles still available:': 'पास में अभी उपलब्ध बंडल:',
  'Claim this': 'इसे बुक करें',
  Dismiss: 'बंद करें',

  'Claim expired': 'बुकिंग का समय खत्म',
  '{item} from {place} was not picked up in time and went back to stock for other volunteers.':
    '{place} से {item} समय पर नहीं उठाया गया, इसलिए दूसरे स्वयंसेवकों के लिए वापस स्टॉक में चला गया।',

  '{c}°C tonight': 'आज रात {c}°C',
  'all needs met': 'सब ज़रूरतें पूरी',
  'Lucknow tonight: down to {c}°C': 'लखनऊ में आज रात {c}°C तक',
  'most urgent first': 'सबसे ज़रूरी पहले',
  'estimate, forecast unavailable': 'अनुमान, मौसम पूर्वानुमान उपलब्ध नहीं',
  'Urgency score': 'ज़रूरत स्कोर',
  Coldest: 'सबसे ठंडा',
  'Most people': 'सबसे ज़्यादा लोग',
  'Waiting longest': 'सबसे लंबा इंतज़ार',
  'Biggest gap': 'सबसे बड़ी कमी',
  'Reroute suggested': 'रास्ता बदलने का सुझाव',
  '{from} now needs {n} fewer.': '{from} को अब {n} कम चाहिए।',
  '{to} still needs {need}': '{to} को अभी भी {need} चाहिए',
  '{km} km away': '{km} किमी दूर',
  'Go to {to}': '{to} जाएँ',
  'Reroute to {to}': '{to} की ओर मोड़ा',
  'Keep going': 'जहाँ जा रहे थे, वहीं जाएँ',
  OK: 'ठीक है',
  '{from} now needs {n} fewer, and no other shelter needs this right now. Deliver anyway — extras will be used.':
    '{from} को अब {n} कम चाहिए, और अभी किसी और बसेरे को इसकी ज़रूरत नहीं है। फिर भी पहुँचा दें — ज़्यादा सामान काम आएगा।',

  // shelter portal
  'Shelter needs': 'बसेरे की ज़रूरतें',
  'People staying tonight': 'आज रात रुकने वाले लोग',
  'How many more do you need tonight?': 'आज रात और कितने चाहिए?',
  '{n} delivered tonight': 'आज रात {n} पहुँचे',
  'Save changes': 'बदलाव सेव करें',
  'Saving…': 'सेव हो रहा है…',
  'Saved ✓': 'सेव हो गया ✓',
  'Unsaved changes': 'बदलाव अभी सेव नहीं हुए',
  'Someone else updated these needs just now. We loaded the latest numbers — please check and save again.':
    'अभी-अभी किसी और ने ये ज़रूरतें बदलीं। हमने नए आँकड़े दिखा दिए हैं — कृपया देखकर फिर से सेव करें।',
  'Could not save. Check your connection and try again.': 'सेव नहीं हो पाया। नेटवर्क देखकर फिर कोशिश करें।',
  'This link is not valid. Please ask the volunteer coordinator for a new link.':
    'यह लिंक मान्य नहीं है। कृपया स्वयंसेवक समन्वयक से नया लिंक माँगें।',
  'No account needed. Keep this link private — anyone with it can update your needs.':
    'किसी अकाउंट की ज़रूरत नहीं। यह लिंक किसी को न दें — जिसके पास यह लिंक है, वह आपकी ज़रूरतें बदल सकता है।',

  // redesign
  'Lucknow volunteers': 'लखनऊ स्वयंसेवक',
  'Tonight in Lucknow': 'आज रात लखनऊ में',
  '{n} shelters waiting': '{n} रैन बसेरे इंतज़ार में',
  '{n} items still needed': '{n} चीज़ें अभी चाहिए',
  'Claim a bundle, carry it over, warm someone up.': 'बंडल बुक करें, पहुँचाएँ, किसी को गर्माहट दें।',
  'Coldest forecast tonight': 'आज रात का सबसे कम तापमान',
  'items ready': 'चीज़ें तैयार',
  'active runs': 'चालू डिलीवरी',
  'delivered tonight': 'आज रात पहुँचाई गईं',
  'Who needs it most': 'सबसे ज़्यादा ज़रूरत किसे है',
  'Ranked by tonight’s cold, people and waiting time': 'आज रात की ठंड, लोगों और इंतज़ार के हिसाब से क्रम',
  'to pick up': 'पिकअप तक',
  Claimed: 'बुक किया',
  'needs {n} fewer': '{n} कम चाहिए',
  '{km} km': '{km} कि.मी.',
  'still needs {need}': 'अभी {need} चाहिए',
  'Coldest shelters first': 'सबसे ठंडे बसेरे पहले',
  'One tap to claim': 'एक टैप में बुक',
  'Never double-booked': 'कभी डबल बुकिंग नहीं',
  'Your shelter': 'आपका रैन बसेरा',
});
