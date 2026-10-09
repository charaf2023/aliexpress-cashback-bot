export const supportedLocales = ['ar', 'en', 'fr'] as const
export type PublicLocale = typeof supportedLocales[number]

const ar = {
  pageTitle: 'Cashly | استرجع جزءاً من أموالك',
  pageDescription: 'تسوّق عبر Cashly، تابع الكاش باك، واسحب رصيدك المتاح بسهولة.',
  skip: 'انتقل إلى المحتوى',
  menuOpen: 'فتح القائمة',
  menuClose: 'إغلاق القائمة',
  language: 'اللغة',
  navHow: 'كيف يعمل؟',
  navCashback: 'الكاش باك',
  navWithdrawals: 'السحوبات',
  navFaq: 'الأسئلة',
  login: 'المتابعة عبر Telegram',
  loginUnavailable: 'تسجيل الدخول عبر الويب سيتوفر قريباً',
  eyebrow: 'كاش باك أوضح. تسوّق أذكى.',
  heroTitle: 'استرجع جزءاً من أموالك',
  heroTitleLead: 'استرجع جزءاً',
  heroTitleAccent: 'من أموالك',
  heroLead: 'ابدأ التسوق من Cashly، اشترِ المنتجات المؤهلة من AliExpress، وتابع الكاش باك حتى يصبح متاحاً للسحب.',
  start: 'ابدأ مع Cashly',
  learn: 'كيف يعمل Cashly؟',
  availableNow: 'متاح الآن عبر بوت Telegram',
  mascotAlt: 'مكان مخصص للروبوت الرسمي لشخصية Cashly',
  mascotPending: 'الروبوت الرسمي لـ Cashly',
  mascotNote: 'سيتم وضع الرسم النهائي هنا دون تغيير تصميم الصفحة.',
  demo: 'عرض توضيحي للمنتج',
  previewShop: 'تسوّق عبر رابط متتبّع',
  previewEarn: 'تابع الكاش باك بوضوح',
  previewWithdraw: 'اسحب رصيدك عند توفره',
  previewAdded: 'تمت إضافة كاش باك',
  trustLine: 'تجربة بسيطة، واضحة، وتحترم خصوصيتك',
  howKicker: 'ثلاث خطوات فقط',
  howTitle: 'كيف يعمل Cashly؟',
  howLead: 'رحلة بسيطة من التسوق إلى السحب، مع معلومات واضحة في كل مرحلة.',
  howOneTitle: 'تسوّق عبر Cashly',
  howOneBody: 'ابدأ من Cashly واستخدم رابط AliExpress المتتبّع قبل إتمام طلبك.',
  howTwoTitle: 'اجمع الكاش باك',
  howTwoBody: 'الطلبات المؤهلة قد تولّد كاش باك بعد معالجة مزوّد الخدمة.',
  howThreeTitle: 'اسحب رصيدك المتاح',
  howThreeBody: 'عندما يصبح الكاش باك متاحاً، اسحب كامل الرصيد وفق قواعد Cashly.',
  whyKicker: 'مصمم للوضوح',
  whyTitle: 'لماذا Cashly؟',
  whyLead: 'واجهة بسيطة تساعدك على فهم طلباتك ورصيدك من دون مصطلحات معقدة.',
  whyTrackingTitle: 'متابعة بسيطة',
  whyTrackingBody: 'تابع رحلة طلبات الكاش باك بلغة واضحة.',
  whyHistoryTitle: 'سجل واضح',
  whyHistoryBody: 'طلباتك والكاش باك والسحوبات في حساب Cashly واحد.',
  whyWithdrawTitle: 'سحب منظم',
  whyWithdrawBody: 'شاهد الحد الأدنى والطرق المتاحة قبل تأكيد السحب.',
  whyLanguageTitle: 'ثلاث لغات',
  whyLanguageBody: 'العربية والإنجليزية والفرنسية، مع تجربة عربية كاملة من اليمين لليسار.',
  whyEcosystemTitle: 'Telegram + Web',
  whyEcosystemBody: 'واجهات مختلفة لحساب Cashly نفسه، من دون حسابات مكررة.',
  cashbackKicker: 'الحقيقة قبل الزينة',
  cashbackTitle: 'كيف يصبح الشراء كاش باك؟',
  cashbackLead: 'ابدأ دائماً من مسار Cashly المتتبّع. بعض المشتريات المؤهلة قد تولّد كاش باك، لكن النتيجة ليست مضمونة لكل طلب.',
  cashbackStepOne: 'ابدأ من Cashly قبل الشراء',
  cashbackStepTwo: 'أكمل الطلب على AliExpress عبر المسار المتتبّع',
  cashbackStepThree: 'انتظر معالجة الطلب والتحقق من أهليته',
  cashbackStepFour: 'اسحب الكاش باك بعد أن يصبح متاحاً',
  processingNote: 'قد يحتاج الكاش باك وقتاً للمعالجة قبل أن يصبح قابلاً للسحب.',
  withdrawalsKicker: 'سحب واضح',
  withdrawalsTitle: 'رصيد متاح، قرار بسيط.',
  withdrawalsLead: 'عند بلوغ الحد الأدنى، يسحب Cashly كامل رصيدك المتاح. طرق الدفع المتاحة تظهر لك ديناميكياً داخل Cashly.',
  withdrawalsPointOne: 'المتاح فقط هو القابل للسحب',
  withdrawalsPointTwo: 'يظهر الحد الأدنى الحالي قبل المتابعة',
  withdrawalsPointThree: 'لا نقسم عنصر كاش باك واحداً بين دفعتين',
  trustKicker: 'نشاط حقيقي فقط',
  trustTitle: 'شاهد نشاط Cashly الحقيقي',
  trustLead: 'لا شهادات مزيفة ولا أرقام مصطنعة. قناة النشاط تعرض أحداثاً حقيقية بصياغة تحمي خصوصية العملاء.',
  activity: 'قناة الكاش باك والسحوبات',
  official: 'الأخبار الرسمية',
  deals: 'العروض',
  ecosystemKicker: 'Cashly معك اليوم',
  ecosystemTitle: 'ابدأ عبر Telegram',
  ecosystemLead: 'بوت Cashly هو واجهة العميل الحالية للتسوّق ومتابعة الطلبات والكاش باك والسحب واللغة والدعم.',
  bot: 'فتح بوت Cashly',
  faqKicker: 'إجابات مباشرة',
  faqTitle: 'أسئلة مهمة قبل أن تبدأ',
  faqOneQ: 'ما هو Cashly؟',
  faqOneA: 'Cashly منصة تساعدك على بدء مشتريات AliExpress عبر مسار متتبّع ومتابعة الكاش باك المؤهل ثم سحبه عند توفره.',
  faqTwoQ: 'كيف يعمل الكاش باك؟',
  faqTwoA: 'تبدأ من Cashly، تفتح رابط التسوق المتتبّع، ثم تكمل طلبك. إذا كان الطلب مؤهلاً وأكّد مزوّد الخدمة ذلك، يُحتسب الكاش باك لحسابك.',
  faqThreeQ: 'لماذا لا يصبح الكاش باك قابلاً للسحب فوراً؟',
  faqThreeA: 'يحتاج مزوّد الخدمة إلى معالجة الطلب والتحقق من حالته وأهليته. لذلك يمر الكاش باك بمرحلة انتظار قبل أن يصبح متاحاً.',
  faqFourQ: 'كيف تعمل السحوبات؟',
  faqFourA: 'عند بلوغ الحد الأدنى، تختار من طرق الدفع المتاحة وتسحب كامل رصيدك المتاح وفق قواعد Cashly المعروضة لك.',
  faqFiveQ: 'هل أحتاج إلى Telegram؟',
  faqFiveA: 'Telegram هو واجهة Cashly المتاحة اليوم. الموقع العام يشرح الخدمة، والبوابة الإلكترونية الكاملة ستستخدم حساب Cashly نفسه مستقبلاً.',
  faqSixQ: 'هل كل طلب من AliExpress مؤهل؟',
  faqSixA: 'لا. الأهلية تعتمد على التتبّع وشروط العرض ونتيجة مزوّد الخدمة. لا يضمن Cashly الكاش باك لكل عملية شراء.',
  finalTitle: 'تسوّق. اربح. اسحب.',
  finalLead: 'ابدأ رحلتك مع Cashly من Telegram اليوم.',
  footerTagline: 'Shopping that gives back.',
  footerNavigate: 'استكشف',
  footerCommunity: 'قنوات Cashly',
  footerNote: 'Cashly خدمة مستقلة وليست الموقع الرسمي لـ AliExpress.',
} as const

export type TranslationKey = keyof typeof ar
type TranslationTable = Record<TranslationKey, string>

const en: TranslationTable = {
  heroTitleLead: 'Shopping that',
  heroTitleAccent: 'gives back.',
  previewAdded: 'Cashback added',
  trustLine: 'Simple, clear, and respectful of your privacy',
  pageTitle: 'Cashly | Shopping that gives back', pageDescription: 'Shop through Cashly, track eligible cashback, and withdraw your available balance simply.', skip: 'Skip to content', menuOpen: 'Open menu', menuClose: 'Close menu', language: 'Language', navHow: 'How it works', navCashback: 'Cashback', navWithdrawals: 'Withdrawals', navFaq: 'FAQ', login: 'Continue with Telegram', loginUnavailable: 'Web sign-in is coming soon', eyebrow: 'Clearer cashback. Smarter shopping.', heroTitle: 'Shopping that gives back.', heroLead: 'Start shopping from Cashly, buy eligible products on AliExpress, and follow your cashback until it becomes available to withdraw.', start: 'Start with Cashly', learn: 'How Cashly works', availableNow: 'Available now through the Telegram bot', mascotAlt: 'Reserved space for the approved Cashly robot mascot', mascotPending: 'Official Cashly robot', mascotNote: 'The final approved artwork drops into this slot without redesigning the page.', demo: 'Illustrative product preview', previewShop: 'Shop through a tracked link', previewEarn: 'Follow cashback clearly', previewWithdraw: 'Withdraw when available', howKicker: 'Only three steps', howTitle: 'How Cashly works', howLead: 'A simple journey from shopping to withdrawal, with clear information at every stage.', howOneTitle: 'Shop through Cashly', howOneBody: 'Begin in Cashly and use the tracked shopping route before completing your order.', howTwoTitle: 'Earn cashback', howTwoBody: 'Eligible orders may generate cashback after provider processing.', howThreeTitle: 'Withdraw available cashback', howThreeBody: 'When cashback becomes available, withdraw your full balance under Cashly rules.', whyKicker: 'Designed for clarity', whyTitle: 'Why Cashly?', whyLead: 'A simple interface that helps you understand orders and balances without technical language.', whyTrackingTitle: 'Simple tracking', whyTrackingBody: 'Follow cashback orders in customer-friendly language.', whyHistoryTitle: 'Clear history', whyHistoryBody: 'Orders, cashback, and withdrawals belong to one Cashly account.', whyWithdrawTitle: 'Organized withdrawals', whyWithdrawBody: 'See the current minimum and available methods before confirming.', whyLanguageTitle: 'Three languages', whyLanguageBody: 'Arabic, English, and French, including a complete right-to-left Arabic experience.', whyEcosystemTitle: 'Telegram + Web', whyEcosystemBody: 'Different interfaces for the same Cashly account—never duplicate accounts.', cashbackKicker: 'Truth before decoration', cashbackTitle: 'How does shopping become cashback?', cashbackLead: 'Always begin through Cashly’s tracked flow. Some qualifying purchases may generate cashback, but not every order is guaranteed to qualify.', cashbackStepOne: 'Start in Cashly before shopping', cashbackStepTwo: 'Complete the AliExpress order through the tracked route', cashbackStepThree: 'Allow time for processing and eligibility checks', cashbackStepFour: 'Withdraw after cashback becomes available', processingNote: 'Provider processing can take time before cashback becomes withdrawable.', withdrawalsKicker: 'Clear withdrawals', withdrawalsTitle: 'Available balance. Simple decision.', withdrawalsLead: 'Once the minimum is reached, Cashly withdraws your full available balance. Available payout methods are shown dynamically inside Cashly.', withdrawalsPointOne: 'Only available cashback can be withdrawn', withdrawalsPointTwo: 'The current minimum is shown before you continue', withdrawalsPointThree: 'One cashback item is never split between payouts', trustKicker: 'Real activity only', trustTitle: 'See real Cashly activity', trustLead: 'No fake testimonials or invented numbers. The Activity channel shows genuine events while protecting customer privacy.', activity: 'Cashback & withdrawals activity', official: 'Official news', deals: 'Deals', ecosystemKicker: 'Cashly is here today', ecosystemTitle: 'Start on Telegram', ecosystemLead: 'The Cashly bot is the customer home today: shopping, orders, cashback, withdrawals, language, and support.', bot: 'Open the Cashly bot', faqKicker: 'Straight answers', faqTitle: 'Important questions before you start', faqOneQ: 'What is Cashly?', faqOneA: 'Cashly helps you begin AliExpress purchases through a tracked route, follow eligible cashback, and withdraw it when available.', faqTwoQ: 'How does cashback work?', faqTwoA: 'Begin in Cashly, open the tracked shopping link, and complete your order. If the order qualifies and the provider confirms it, cashback is recorded for your account.', faqThreeQ: 'Why is cashback not immediately withdrawable?', faqThreeA: 'The provider needs time to process the order and verify its state and eligibility, so cashback can remain unavailable for a period.', faqFourQ: 'How do withdrawals work?', faqFourA: 'Once you reach the minimum, choose an available payout method and withdraw your full available balance under the rules shown by Cashly.', faqFiveQ: 'Do I need Telegram?', faqFiveA: 'Telegram is the available Cashly customer interface today. The public site explains the service, and the future web portal will use the same Cashly account.', faqSixQ: 'Does every AliExpress order qualify?', faqSixA: 'No. Eligibility depends on tracking, offer terms, and the provider result. Cashly does not guarantee cashback for every purchase.', finalTitle: 'Shop. Earn. Withdraw.', finalLead: 'Start your Cashly journey on Telegram today.', footerTagline: 'Shopping that gives back.', footerNavigate: 'Explore', footerCommunity: 'Cashly channels', footerNote: 'Cashly is an independent service and is not the official AliExpress website.',
}

const fr: TranslationTable = {
  heroTitleLead: 'Vos achats vous',
  heroTitleAccent: 'récompensent.',
  previewAdded: 'Cashback ajouté',
  trustLine: 'Une expérience simple, claire et respectueuse de votre vie privée',
  pageTitle: 'Cashly | Vos achats vous récompensent', pageDescription: 'Achetez via Cashly, suivez votre cashback éligible et retirez simplement votre solde disponible.', skip: 'Aller au contenu', menuOpen: 'Ouvrir le menu', menuClose: 'Fermer le menu', language: 'Langue', navHow: 'Fonctionnement', navCashback: 'Cashback', navWithdrawals: 'Retraits', navFaq: 'FAQ', login: 'Continuer avec Telegram', loginUnavailable: 'La connexion Web arrive bientôt', eyebrow: 'Un cashback plus clair. Des achats plus malins.', heroTitle: 'Vos achats vous récompensent.', heroLead: 'Commencez vos achats depuis Cashly, achetez des produits éligibles sur AliExpress et suivez votre cashback jusqu’à ce qu’il soit disponible au retrait.', start: 'Commencer avec Cashly', learn: 'Comment fonctionne Cashly ?', availableNow: 'Disponible maintenant via le bot Telegram', mascotAlt: 'Emplacement réservé à la mascotte robot officielle Cashly', mascotPending: 'Robot officiel Cashly', mascotNote: 'L’illustration finale approuvée remplacera cet emplacement sans modifier la page.', demo: 'Aperçu produit illustratif', previewShop: 'Achetez via un lien suivi', previewEarn: 'Suivez clairement le cashback', previewWithdraw: 'Retirez lorsqu’il est disponible', howKicker: 'Trois étapes seulement', howTitle: 'Comment fonctionne Cashly ?', howLead: 'Un parcours simple de l’achat au retrait, avec des informations claires à chaque étape.', howOneTitle: 'Achetez via Cashly', howOneBody: 'Commencez dans Cashly et utilisez le parcours d’achat suivi avant de finaliser votre commande.', howTwoTitle: 'Gagnez du cashback', howTwoBody: 'Les commandes éligibles peuvent générer du cashback après le traitement du fournisseur.', howThreeTitle: 'Retirez le cashback disponible', howThreeBody: 'Lorsque le cashback devient disponible, retirez la totalité du solde selon les règles Cashly.', whyKicker: 'Pensé pour être clair', whyTitle: 'Pourquoi Cashly ?', whyLead: 'Une interface simple pour comprendre vos commandes et votre solde sans vocabulaire technique.', whyTrackingTitle: 'Suivi simple', whyTrackingBody: 'Suivez vos commandes cashback avec des mots faciles à comprendre.', whyHistoryTitle: 'Historique clair', whyHistoryBody: 'Commandes, cashback et retraits dans un seul compte Cashly.', whyWithdrawTitle: 'Retraits organisés', whyWithdrawBody: 'Consultez le minimum actuel et les méthodes disponibles avant de confirmer.', whyLanguageTitle: 'Trois langues', whyLanguageBody: 'Arabe, anglais et français, avec une véritable expérience arabe de droite à gauche.', whyEcosystemTitle: 'Telegram + Web', whyEcosystemBody: 'Plusieurs interfaces pour le même compte Cashly, sans comptes en double.', cashbackKicker: 'La vérité avant le décor', cashbackTitle: 'Comment un achat devient-il du cashback ?', cashbackLead: 'Commencez toujours par le parcours suivi de Cashly. Certains achats éligibles peuvent générer du cashback, mais chaque commande n’est pas garantie.', cashbackStepOne: 'Commencez dans Cashly avant l’achat', cashbackStepTwo: 'Finalisez la commande AliExpress via le parcours suivi', cashbackStepThree: 'Attendez le traitement et la vérification de l’éligibilité', cashbackStepFour: 'Retirez le cashback lorsqu’il devient disponible', processingNote: 'Le traitement du fournisseur peut prendre du temps avant que le cashback soit retirable.', withdrawalsKicker: 'Des retraits clairs', withdrawalsTitle: 'Solde disponible. Décision simple.', withdrawalsLead: 'Lorsque le minimum est atteint, Cashly retire la totalité de votre solde disponible. Les méthodes de paiement disponibles sont affichées dynamiquement dans Cashly.', withdrawalsPointOne: 'Seul le cashback disponible peut être retiré', withdrawalsPointTwo: 'Le minimum actuel est affiché avant de continuer', withdrawalsPointThree: 'Un même cashback n’est jamais divisé entre deux paiements', trustKicker: 'Uniquement de l’activité réelle', trustTitle: 'Découvrez l’activité réelle de Cashly', trustLead: 'Aucun faux témoignage ni chiffre inventé. Le canal Activité montre des événements réels tout en protégeant la vie privée des clients.', activity: 'Activité cashback et retraits', official: 'Actualités officielles', deals: 'Offres', ecosystemKicker: 'Cashly est disponible aujourd’hui', ecosystemTitle: 'Commencez sur Telegram', ecosystemLead: 'Le bot Cashly est aujourd’hui l’espace client : achats, commandes, cashback, retraits, langue et assistance.', bot: 'Ouvrir le bot Cashly', faqKicker: 'Des réponses directes', faqTitle: 'Questions importantes avant de commencer', faqOneQ: 'Qu’est-ce que Cashly ?', faqOneA: 'Cashly vous aide à commencer vos achats AliExpress via un parcours suivi, à suivre le cashback éligible et à le retirer lorsqu’il devient disponible.', faqTwoQ: 'Comment fonctionne le cashback ?', faqTwoA: 'Commencez dans Cashly, ouvrez le lien d’achat suivi puis finalisez votre commande. Si elle est éligible et confirmée par le fournisseur, le cashback est enregistré sur votre compte.', faqThreeQ: 'Pourquoi le cashback n’est-il pas immédiatement retirable ?', faqThreeA: 'Le fournisseur doit traiter la commande et vérifier son état et son éligibilité. Le cashback peut donc rester indisponible pendant un certain temps.', faqFourQ: 'Comment fonctionnent les retraits ?', faqFourA: 'Lorsque le minimum est atteint, choisissez une méthode disponible et retirez la totalité du solde disponible selon les règles affichées par Cashly.', faqFiveQ: 'Ai-je besoin de Telegram ?', faqFiveA: 'Telegram est aujourd’hui l’interface client disponible. Le site public explique le service et le futur portail Web utilisera le même compte Cashly.', faqSixQ: 'Toutes les commandes AliExpress sont-elles éligibles ?', faqSixA: 'Non. L’éligibilité dépend du suivi, des conditions de l’offre et du résultat du fournisseur. Cashly ne garantit pas du cashback pour chaque achat.', finalTitle: 'Achetez. Gagnez. Retirez.', finalLead: 'Commencez votre expérience Cashly sur Telegram dès aujourd’hui.', footerTagline: 'Shopping that gives back.', footerNavigate: 'Explorer', footerCommunity: 'Canaux Cashly', footerNote: 'Cashly est un service indépendant et n’est pas le site officiel d’AliExpress.',
}

const approvedHomepageCopy: Record<PublicLocale, Partial<TranslationTable>> = {
  ar: {
    eyebrow: 'تسوّق واربح كاش باك. تسوّق بذكاء!',
    heroTitle: 'استرجع جزءاً من أموالك',
    heroTitleLead: 'استرجع جزءاً',
    heroTitleAccent: 'من أموالك',
    heroLead: 'انسخ رابط المنتج من AliExpress، وألصقه في Cashly، واشترِ عبر رابط الكاش باك، ثم أضف رقم الطلب بعد الشراء ليتمكن Cashly من متابعة الكاش باك الخاص بك.',
    learn: 'كيف أربح؟',
    howKicker: 'خمس خطوات واضحة',
  },
  en: {
    heroTitle: 'Buy and earn cashback. Shop smarter!',
    heroTitleLead: 'Buy and earn cashback.',
    heroTitleAccent: 'Shop smarter!',
    heroLead: 'Copy the AliExpress product link, paste it into Cashly, buy through your cashback link, then submit your AliExpress Order ID so Cashly can track your cashback claim.',
    learn: 'Learn how',
    howKicker: 'Five clear steps',
  },
  fr: {
    heroTitle: 'Achetez et gagnez du cashback. Achetez plus malin !',
    heroTitleLead: 'Achetez et gagnez du cashback.',
    heroTitleAccent: 'Achetez plus malin !',
    heroLead: 'Copiez le lien du produit AliExpress, collez-le dans Cashly, achetez via votre lien cashback, puis ajoutez votre numéro de commande AliExpress pour que Cashly puisse suivre votre demande de cashback.',
    learn: 'Découvrez comment',
    howKicker: 'Cinq étapes claires',
  },
}

export const translations: Record<PublicLocale, TranslationTable> = {
  ar: { ...ar, ...approvedHomepageCopy.ar },
  en: { ...en, ...approvedHomepageCopy.en },
  fr: { ...fr, ...approvedHomepageCopy.fr },
}

export function normalizePublicLocale(value: string | null | undefined): PublicLocale {
  return supportedLocales.includes(value as PublicLocale) ? value as PublicLocale : 'ar'
}

export function localeDirection(locale: PublicLocale): 'rtl' | 'ltr' {
  return locale === 'ar' ? 'rtl' : 'ltr'
}

export function publicText(locale: PublicLocale, key: TranslationKey): string {
  return translations[locale][key]
}
