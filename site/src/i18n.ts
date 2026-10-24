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
  login: 'فتح حسابي',
  authEntry: 'تسجيل الدخول / إنشاء حساب',
  loginUnavailable: 'تسجيل الدخول غير متاح مؤقتاً',
  eyebrow: 'كاش باك أوضح. تسوّق أذكى.',
  heroTitle: 'استرجع جزءاً من أموالك',
  heroTitleLead: 'استرجع جزءاً',
  heroTitleAccent: 'من أموالك',
  heroLead: 'ابدأ التسوق من Cashly، اشترِ المنتجات المؤهلة من AliExpress، وتابع الكاش باك حتى يصبح متاحاً للسحب.',
  start: 'ابدأ مع Cashly',
  learn: 'كيف يعمل Cashly؟',
  availableNow: 'متاح عبر الموقع وTelegram',
  mascotAlt: 'مكان مخصص للروبوت الرسمي لشخصية Cashly',
  mascotPending: 'الروبوت الرسمي لـ Cashly',
  mascotNote: 'سيتم وضع الرسم النهائي هنا دون تغيير تصميم الصفحة.',
  demo: 'عرض توضيحي للمنتج',
  previewShop: 'تسوّق عبر رابط متتبّع',
  previewEarn: 'تابع الكاش باك بوضوح',
  previewWithdraw: 'اسحب رصيدك عند توفره',
  previewAdded: 'تمت إضافة كاش باك',
  trustLine: 'تجربة بسيطة، واضحة، وتحترم خصوصيتك',
  howKicker: 'سبع خطوات واضحة',
  howTitle: 'كيف يعمل Cashly؟',
  howLead: 'رحلة بسيطة من التسوق إلى السحب، مع معلومات واضحة في كل مرحلة.',
  journeyKicker: 'رحلتك مع Cashly',
  journeyTitle: 'كيف تربح مع Cashly؟',
  journeySubtitle: 'من التسوق إلى السحب',
  journeyLead: 'تسوّق من AliExpress عبر Cashly واسترجع جزءًا من قيمة مشترياتك.',
  journeyAccountTitle: 'سجّل دخولك',
  journeyAccountBody: 'أنشئ حسابك في Cashly أو سجّل دخولك لبدء رحلتك.',
  journeyAccountReadyTitle: 'حسابك جاهز',
  journeyAccountReadyBody: 'حسابك في Cashly جاهز — ابدأ باكتشاف العروض المناسبة لك.',
  journeyStepTwoTitle: 'تسوّق من AliExpress',
  journeyStepTwoBody: 'تصفّح العروض واختر المنتج الذي يناسبك.',
  journeyStepThreeTitle: 'أكمل عملية الشراء',
  journeyStepThreeBody: 'انتقل إلى AliExpress عبر الرابط وأكمل شراءك كالمعتاد.',
  journeyStepFourTitle: 'تابع طلبك والكاش باك',
  journeyStepFourBody: 'بعد تأكيد طلبك يظهر الكاش باك ويتدرج حسب حالة الطلب. أضف طلبك إلى Cashly: افتح AliExpress ← طلباتي. ابحث عن طلبك وانسخ رقم المرجع، ثم ارجع إلى حسابك في Cashly والصقه في إضافة طلب. إذا كان الطلب مؤهلاً، يواصل الكاش باك التقدّم عبر مراحله.',
  journeyStepFiveTitle: 'اسحب أرباحك',
  journeyStepFiveBody: 'عندما يصبح الكاش باك متاحًا، يمكنك طلب السحب عبر الطرق المتاحة.',
  journeyEstimated: 'تقديري',
  journeyConfirmed: 'مؤكد · غير متاح للسحب',
  journeyAvailable: 'متاح',
  journeyCtaKicker: 'خطوتك التالية تبدأ هنا',
  journeyCtaTitle: 'تسوّق، تتبّع، واسحب كاش باك',
  journeyCtaBody: 'اكتشف العروض وابدأ رحلتك مع Cashly.',
  journeyCtaButton: 'استكشف العروض',
  howOneTitle: 'تسوّق عبر Cashly',
  howOneBody: 'ابدأ من Cashly واستخدم رابط AliExpress المتتبّع قبل إتمام طلبك.',
  howTwoTitle: 'اجمع الكاش باك',
  howTwoBody: 'إذا كان الطلب مؤهلاً، يتقدّم الكاش باك عبر مراحله بوضوح.',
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
  cashbackKicker: 'رحلة واضحة',
  cashbackTitle: 'كيف يصبح الشراء كاش باك؟',
  cashbackLead: 'ابدأ من Cashly وأكمل الشراء عبر الرابط المخصص. إذا كان الطلب مؤهلاً، يمكنك متابعة تقدّم الكاش باك في حسابك.',
  cashbackStepOne: 'ابدأ من Cashly قبل الشراء',
  cashbackStepTwo: 'أكمل الطلب على AliExpress عبر المسار المتتبّع',
  cashbackStepThree: 'انتظر تحديث المنصة وظهور تقدّم الكاش باك',
  cashbackStepFour: 'اسحب الكاش باك بعد أن يصبح متاحاً',
  processingNote: 'قد يحتاج تحديث حالة الطلب بعض الوقت قبل أن يصبح الكاش باك متاحاً للسحب.',
  withdrawalsKicker: 'سحب واضح',
  withdrawalsTitle: 'رصيد متاح، قرار بسيط.',
  withdrawalsLead: 'اختر بين USDT وتعبئة الهاتف عند توفرهما، وابدأ السحب من حد أدنى حالي قدره $5.00.',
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
  ecosystemTitle: 'Telegram + Web',
  ecosystemLead: 'Cashly متاح عبر الموقع وTelegram — واجهتان لنفس منصة Cashly.',
  bot: 'فتح بوت Cashly',
  faqKicker: 'إجابات مباشرة',
  faqTitle: 'أسئلة مهمة قبل أن تبدأ',
  faqOneQ: 'ما هو Cashly؟',
  faqOneA: 'Cashly منصة تساعدك على بدء مشتريات AliExpress عبر مسار متتبّع ومتابعة الكاش باك المؤهل ثم سحبه عند توفره.',
  faqTwoQ: 'كيف يعمل الكاش باك؟',
  faqTwoA: 'ابدأ من Cashly وأكمل طلبك عبر الرابط المخصص. بعد الشراء ننتظر تحديث المنصة، وإذا كان الطلب مؤهلاً يتقدّم الكاش باك عبر مراحله.',
  faqThreeQ: 'لماذا لا يصبح الكاش باك قابلاً للسحب فوراً؟',
  faqThreeA: 'تمر حالة الطلب والكاش باك بمراحل قبل الإتاحة، لذلك قد يظهر الكاش باك مؤكداً قبل أن يصبح قابلاً للسحب.',
  faqFourQ: 'كيف تعمل السحوبات؟',
  faqFourA: 'عند بلوغ الحد الأدنى، تختار من طرق الدفع المتاحة وتسحب كامل رصيدك المتاح وفق قواعد Cashly المعروضة لك.',
  faqFiveQ: 'هل أحتاج إلى Telegram؟',
  faqFiveA: 'لا. Cashly متاح عبر الموقع وTelegram، وهما واجهتان لنفس منصة Cashly.',
  faqSixQ: 'هل كل طلب من AliExpress مؤهل؟',
  faqSixA: 'لا. الأهلية تعتمد على التتبّع وشروط العرض ونتيجة مزوّد الخدمة. لا يضمن Cashly الكاش باك لكل عملية شراء.',
  finalTitle: 'تسوّق. اربح. اسحب.',
  finalLead: 'ابدأ رحلتك مع Cashly عبر الموقع أو Telegram.',
  footerTagline: 'Shopping that gives back.',
  footerNavigate: 'استكشف',
  footerCommunity: 'قنوات Cashly',
  footerNote: 'Cashly خدمة مستقلة وليست الموقع الرسمي لـ AliExpress.',
} as const

export type TranslationKey = keyof typeof ar
type TranslationTable = Record<TranslationKey, string>

const en: TranslationTable = {
  ...ar,
  heroTitleLead: 'Shopping that',
  heroTitleAccent: 'gives back.',
  previewAdded: 'Cashback added',
  trustLine: 'Simple, clear, and respectful of your privacy',
  pageTitle: 'Cashly | Shopping that gives back', pageDescription: 'Shop through Cashly, track eligible cashback, and withdraw your available balance simply.', skip: 'Skip to content', menuOpen: 'Open menu', menuClose: 'Close menu', language: 'Language', navHow: 'How it works', navCashback: 'Cashback', navWithdrawals: 'Withdrawals', navFaq: 'FAQ', login: 'Open my account', loginUnavailable: 'Sign-in is temporarily unavailable', eyebrow: 'Clearer cashback. Smarter shopping.', heroTitle: 'Shopping that gives back.', heroLead: 'Start shopping from Cashly, buy eligible products on AliExpress, and follow your cashback until it becomes available to withdraw.', start: 'Start with Cashly', learn: 'How Cashly works', availableNow: 'Available on Web and Telegram', mascotAlt: 'Reserved space for the approved Cashly robot mascot', mascotPending: 'Official Cashly robot', mascotNote: 'The final approved artwork drops into this slot without redesigning the page.', demo: 'Illustrative product preview', previewShop: 'Shop through a tracked link', previewEarn: 'Follow cashback clearly', previewWithdraw: 'Withdraw when available', howKicker: 'Seven clear steps', howTitle: 'How Cashly works', howLead: 'A simple journey from shopping to withdrawal, with clear information at every stage.', howOneTitle: 'Shop through Cashly', howOneBody: 'Begin in Cashly and use the tracked shopping route before completing your order.', howTwoTitle: 'Follow cashback', howTwoBody: 'If the order is eligible, cashback progresses through clear stages.', howThreeTitle: 'Withdraw available cashback', howThreeBody: 'When cashback becomes available, withdraw your full balance under Cashly rules.', whyKicker: 'Designed for clarity', whyTitle: 'Why Cashly?', whyLead: 'A simple interface that helps you understand orders and balances without technical language.', whyTrackingTitle: 'Simple tracking', whyTrackingBody: 'Follow cashback orders in customer-friendly language.', whyHistoryTitle: 'Clear history', whyHistoryBody: 'Orders, cashback, and withdrawals belong to one Cashly account.', whyWithdrawTitle: 'Organized withdrawals', whyWithdrawBody: 'See the current minimum and available methods before confirming.', whyLanguageTitle: 'Three languages', whyLanguageBody: 'Arabic, English, and French, including a complete right-to-left Arabic experience.', whyEcosystemTitle: 'Telegram + Web', whyEcosystemBody: 'Different interfaces for the same Cashly account—never duplicate accounts.', cashbackKicker: 'A clear journey', cashbackTitle: 'How does shopping become cashback?', cashbackLead: 'Start in Cashly and complete the purchase through your dedicated link. If the order is eligible, follow cashback progress in your account.', cashbackStepOne: 'Start in Cashly before shopping', cashbackStepTwo: 'Complete the AliExpress order through the tracked route', cashbackStepThree: 'Wait for the platform update and cashback progress', cashbackStepFour: 'Withdraw after cashback becomes available', processingNote: 'An order update can take time before cashback becomes available to withdraw.', withdrawalsKicker: 'Clear withdrawals', withdrawalsTitle: 'Available balance. Simple decision.', withdrawalsLead: 'Choose USDT or Mobile top-up when available, with a current minimum withdrawal of $5.00.', withdrawalsPointOne: 'Only available cashback can be withdrawn', withdrawalsPointTwo: 'The current minimum is shown before you continue', withdrawalsPointThree: 'One cashback item is never split between payouts', trustKicker: 'Real activity only', trustTitle: 'See real Cashly activity', trustLead: 'No fake testimonials or invented numbers. The Activity channel shows genuine events while protecting customer privacy.', activity: 'Cashback & withdrawals activity', official: 'Official news', deals: 'Deals', ecosystemKicker: 'One platform, two interfaces', ecosystemTitle: 'Telegram + Web', ecosystemLead: 'Cashly is available on Web and Telegram — two ways to access the same Cashly platform.', bot: 'Open Cashly on Telegram', faqKicker: 'Straight answers', faqTitle: 'Important questions before you start', faqOneQ: 'What is Cashly?', faqOneA: 'Cashly helps you begin AliExpress purchases through a tracked route, follow eligible cashback, and withdraw it when available.', faqTwoQ: 'How does cashback work?', faqTwoA: 'Start in Cashly and complete the order through your dedicated link. After purchase, wait for the platform update; if eligible, cashback progresses through its stages.', faqThreeQ: 'Why is cashback not immediately withdrawable?', faqThreeA: 'The order and cashback move through stages before availability, so cashback can be confirmed before it becomes withdrawable.', faqFourQ: 'How do withdrawals work?', faqFourA: 'Once you reach the minimum, choose an available payout method and withdraw your full available balance under the rules shown by Cashly.', faqFiveQ: 'Do I need Telegram?', faqFiveA: 'No. Cashly is available on Web and Telegram—two ways to access the same Cashly platform.', faqSixQ: 'Does every AliExpress order qualify?', faqSixA: 'No. Eligibility depends on tracking and offer terms. Cashly does not guarantee cashback for every purchase.', finalTitle: 'Shop. Earn. Withdraw.', finalLead: 'Start your Cashly journey on Web or Telegram.', footerTagline: 'Shopping that gives back.', footerNavigate: 'Explore', footerCommunity: 'Cashly channels', footerNote: 'Cashly is an independent service and is not the official AliExpress website.',
}

const fr: TranslationTable = {
  ...ar,
  heroTitleLead: 'Vos achats vous',
  heroTitleAccent: 'récompensent.',
  previewAdded: 'Cashback ajouté',
  trustLine: 'Une expérience simple, claire et respectueuse de votre vie privée',
  pageTitle: 'Cashly | Vos achats vous récompensent', pageDescription: 'Achetez via Cashly, suivez votre cashback éligible et retirez simplement votre solde disponible.', skip: 'Aller au contenu', menuOpen: 'Ouvrir le menu', menuClose: 'Fermer le menu', language: 'Langue', navHow: 'Fonctionnement', navCashback: 'Cashback', navWithdrawals: 'Retraits', navFaq: 'FAQ', login: 'Continuer avec Telegram', loginUnavailable: 'La connexion Web arrive bientôt', eyebrow: 'Un cashback plus clair. Des achats plus malins.', heroTitle: 'Vos achats vous récompensent.', heroLead: 'Commencez vos achats depuis Cashly, achetez des produits éligibles sur AliExpress et suivez votre cashback jusqu’à ce qu’il soit disponible au retrait.', start: 'Commencer avec Cashly', learn: 'Comment fonctionne Cashly ?', availableNow: 'Disponible maintenant via le bot Telegram', mascotAlt: 'Emplacement réservé à la mascotte robot officielle Cashly', mascotPending: 'Robot officiel Cashly', mascotNote: 'L’illustration finale approuvée remplacera cet emplacement sans modifier la page.', demo: 'Aperçu produit illustratif', previewShop: 'Achetez via un lien suivi', previewEarn: 'Suivez clairement le cashback', previewWithdraw: 'Retirez lorsqu’il est disponible', howKicker: 'Trois étapes seulement', howTitle: 'Comment fonctionne Cashly ?', howLead: 'Un parcours simple de l’achat au retrait, avec des informations claires à chaque étape.', howOneTitle: 'Achetez via Cashly', howOneBody: 'Commencez dans Cashly et utilisez le parcours d’achat suivi avant de finaliser votre commande.', howTwoTitle: 'Gagnez du cashback', howTwoBody: 'Les commandes éligibles peuvent générer du cashback après le traitement du fournisseur.', howThreeTitle: 'Retirez le cashback disponible', howThreeBody: 'Lorsque le cashback devient disponible, retirez la totalité du solde selon les règles Cashly.', whyKicker: 'Pensé pour être clair', whyTitle: 'Pourquoi Cashly ?', whyLead: 'Une interface simple pour comprendre vos commandes et votre solde sans vocabulaire technique.', whyTrackingTitle: 'Suivi simple', whyTrackingBody: 'Suivez vos commandes cashback avec des mots faciles à comprendre.', whyHistoryTitle: 'Historique clair', whyHistoryBody: 'Commandes, cashback et retraits dans un seul compte Cashly.', whyWithdrawTitle: 'Retraits organisés', whyWithdrawBody: 'Consultez le minimum actuel et les méthodes disponibles avant de confirmer.', whyLanguageTitle: 'Trois langues', whyLanguageBody: 'Arabe, anglais et français, avec une véritable expérience arabe de droite à gauche.', whyEcosystemTitle: 'Telegram + Web', whyEcosystemBody: 'Plusieurs interfaces pour le même compte Cashly, sans comptes en double.', cashbackKicker: 'La vérité avant le décor', cashbackTitle: 'Comment un achat devient-il du cashback ?', cashbackLead: 'Commencez toujours par le parcours suivi de Cashly. Certains achats éligibles peuvent générer du cashback, mais chaque commande n’est pas garantie.', cashbackStepOne: 'Commencez dans Cashly avant l’achat', cashbackStepTwo: 'Finalisez la commande AliExpress via le parcours suivi', cashbackStepThree: 'Attendez le traitement et la vérification de l’éligibilité', cashbackStepFour: 'Retirez le cashback lorsqu’il devient disponible', processingNote: 'Le traitement du fournisseur peut prendre du temps avant que le cashback soit retirable.', withdrawalsKicker: 'Des retraits clairs', withdrawalsTitle: 'Solde disponible. Décision simple.', withdrawalsLead: 'Lorsque le minimum est atteint, Cashly retire la totalité de votre solde disponible. Les méthodes de paiement disponibles sont affichées dynamiquement dans Cashly.', withdrawalsPointOne: 'Seul le cashback disponible peut être retiré', withdrawalsPointTwo: 'Le minimum actuel est affiché avant de continuer', withdrawalsPointThree: 'Un même cashback n’est jamais divisé entre deux paiements', trustKicker: 'Uniquement de l’activité réelle', trustTitle: 'Découvrez l’activité réelle de Cashly', trustLead: 'Aucun faux témoignage ni chiffre inventé. Le canal Activité montre des événements réels tout en protégeant la vie privée des clients.', activity: 'Activité cashback et retraits', official: 'Actualités officielles', deals: 'Offres', ecosystemKicker: 'Cashly est disponible aujourd’hui', ecosystemTitle: 'Commencez sur Telegram', ecosystemLead: 'Le bot Cashly est aujourd’hui l’espace client : achats, commandes, cashback, retraits, langue et assistance.', bot: 'Ouvrir le bot Cashly', faqKicker: 'Des réponses directes', faqTitle: 'Questions importantes avant de commencer', faqOneQ: 'Qu’est-ce que Cashly ?', faqOneA: 'Cashly vous aide à commencer vos achats AliExpress via un parcours suivi, à suivre le cashback éligible et à le retirer lorsqu’il devient disponible.', faqTwoQ: 'Comment fonctionne le cashback ?', faqTwoA: 'Commencez dans Cashly, ouvrez le lien d’achat suivi puis finalisez votre commande. Si elle est éligible et confirmée par le fournisseur, le cashback est enregistré sur votre compte.', faqThreeQ: 'Pourquoi le cashback n’est-il pas immédiatement retirable ?', faqThreeA: 'Le fournisseur doit traiter la commande et vérifier son état et son éligibilité. Le cashback peut donc rester indisponible pendant un certain temps.', faqFourQ: 'Comment fonctionnent les retraits ?', faqFourA: 'Lorsque le minimum est atteint, choisissez une méthode disponible et retirez la totalité du solde disponible selon les règles affichées par Cashly.', faqFiveQ: 'Ai-je besoin de Telegram ?', faqFiveA: 'Telegram est aujourd’hui l’interface client disponible. Le site public explique le service et le futur portail Web utilisera le même compte Cashly.', faqSixQ: 'Toutes les commandes AliExpress sont-elles éligibles ?', faqSixA: 'Non. L’éligibilité dépend du suivi, des conditions de l’offre et du résultat du fournisseur. Cashly ne garantit pas du cashback pour chaque achat.', finalTitle: 'Achetez. Gagnez. Retirez.', finalLead: 'Commencez votre expérience Cashly sur Telegram dès aujourd’hui.', footerTagline: 'Shopping that gives back.', footerNavigate: 'Explorer', footerCommunity: 'Canaux Cashly', footerNote: 'Cashly est un service indépendant et n’est pas le site officiel d’AliExpress.',
}

const approvedHomepageCopy: Record<PublicLocale, Partial<TranslationTable>> = {
  ar: {
    eyebrow: 'كل عملية شراء = كاش باك',
    heroTitle: 'استرجع جزءا من مشترياتك مع كل عملية شراء من AliExpress',
    heroTitleLead: 'استرجع جزءا من مشترياتك',
    heroTitleAccent: 'مع كل عملية شراء',
    heroLead: 'تسوّق عبر Cashly، ثم أضف رقم مرجع طلبك لتتابع الكاش باك حتى يصبح متاحاً للسحب.',
    start: 'ابدأ الآن',
    learn: 'كيف أربح؟',
    howKicker: 'سبع خطوات واضحة',
  },
  en: {
    journeyKicker: 'Your Cashly journey', journeyTitle: 'How does Cashly work?', journeySubtitle: 'From shopping to withdrawal', journeyLead: 'Shop on AliExpress through Cashly and get part of your purchase back.',
    journeyAccountTitle: 'Sign in to Cashly', journeyAccountBody: 'Create your Cashly account or sign in to begin your journey.', journeyAccountReadyTitle: 'Your account is ready', journeyAccountReadyBody: 'Your Cashly account is ready — start exploring deals picked for you.',
    journeyStepTwoTitle: 'Shop on AliExpress', journeyStepTwoBody: 'Browse the deals and choose a product that suits you.', journeyStepThreeTitle: 'Complete your purchase', journeyStepThreeBody: 'Continue to AliExpress through the link and check out as usual.', journeyStepFourTitle: 'Track your order and cashback', journeyStepFourBody: 'Once your order is confirmed, cashback appears. If eligible, your cashback continues through its stages. Add your order to Cashly: Open AliExpress → My Orders. Find your order and copy its Ref. Number. Then return to your Cashly account and paste it into Add Order.', journeyStepFiveTitle: 'Withdraw your earnings', journeyStepFiveBody: 'When cashback becomes available, request a withdrawal using an available method.',
    journeyEstimated: 'Estimated', journeyConfirmed: 'Confirmed · not withdrawable', journeyAvailable: 'Available', journeyCtaKicker: 'Your next step starts here', journeyCtaTitle: 'Shop, track, and withdraw cashback', journeyCtaBody: 'Explore deals and begin your Cashly journey.', journeyCtaButton: 'Discover deals',
    heroTitle: 'Buy and earn cashback. Shop smarter!',
    heroTitleLead: 'Buy and earn cashback.',
    heroTitleAccent: 'Shop smarter!',
    heroLead: 'Copy the AliExpress product link, paste it into Cashly, buy through your cashback link, then add the Ref. Number found under My Orders to follow your cashback.',
    learn: 'Learn how',
    howKicker: 'Seven clear steps',
    login: 'Open my account', authEntry: 'Sign in / Create account', loginUnavailable: 'Sign-in is temporarily unavailable', availableNow: 'Available on Web and Telegram',
    howTwoBody: 'If the order is eligible, cashback progresses through clear stages.',
    cashbackKicker: 'A clear journey', cashbackLead: 'Start in Cashly and complete the purchase through your dedicated link. If the order is eligible, follow cashback progress in your account.',
    cashbackStepThree: 'Wait for the platform update and cashback progress', processingNote: 'An order update can take time before cashback becomes available to withdraw.',
    withdrawalsLead: 'Choose USDT or Mobile top-up when available, with a current minimum withdrawal of $5.00.',
    ecosystemTitle: 'Telegram + Web', ecosystemLead: 'Cashly is available on Web and Telegram — two ways to access the same Cashly platform.',
    faqTwoA: 'Start in Cashly and complete the order through your dedicated link. After purchase, wait for the platform update; if eligible, cashback progresses through its stages.',
    faqThreeA: 'The order and cashback move through stages before availability, so cashback can be confirmed before it becomes withdrawable.',
    faqFiveA: 'No. Cashly is available on Web and Telegram—two ways to access the same Cashly platform.',
    finalLead: 'Start your Cashly journey on Web or Telegram.',
  },
  fr: {
    journeyKicker: 'Votre parcours avec Cashly', journeyTitle: 'Comment fonctionne Cashly ?', journeySubtitle: 'De l’achat au retrait', journeyLead: 'Achetez sur AliExpress via Cashly et récupérez une partie de vos achats.',
    journeyAccountTitle: 'Connectez-vous', journeyAccountBody: 'Créez votre compte Cashly ou connectez-vous pour commencer.', journeyAccountReadyTitle: 'Votre compte est prêt', journeyAccountReadyBody: 'Votre compte Cashly est prêt — découvrez les offres qui vous correspondent.',
    journeyStepTwoTitle: 'Achetez sur AliExpress', journeyStepTwoBody: 'Parcourez les offres et choisissez le produit qui vous convient.', journeyStepThreeTitle: 'Finalisez votre achat', journeyStepThreeBody: 'Continuez vers AliExpress via le lien et payez comme d’habitude.', journeyStepFourTitle: 'Suivez votre commande et votre cashback', journeyStepFourBody: 'Après confirmation de la commande, le cashback apparaît et progresse selon son statut. Ajoutez votre commande à Cashly : Ouvrez AliExpress → Mes commandes. Trouvez votre commande et copiez son numéro de référence, puis revenez sur votre compte Cashly et collez-le dans Ajouter une commande.', journeyStepFiveTitle: 'Retirez vos gains', journeyStepFiveBody: 'Lorsque le cashback devient disponible, demandez un retrait via les moyens proposés.',
    journeyEstimated: 'Estimé', journeyConfirmed: 'Confirmé · non retirable', journeyAvailable: 'Disponible', journeyCtaKicker: 'La suite commence ici', journeyCtaTitle: 'Achetez, suivez et retirez votre cashback', journeyCtaBody: 'Découvrez les offres et commencez votre parcours avec Cashly.', journeyCtaButton: 'Découvrir les offres',
    heroTitle: 'Achetez et gagnez du cashback. Achetez plus malin !',
    heroTitleLead: 'Achetez et gagnez du cashback.',
    heroTitleAccent: 'Achetez plus malin !',
    heroLead: 'Copiez le lien du produit AliExpress, collez-le dans Cashly, achetez via votre lien cashback, puis ajoutez le numéro de référence trouvé dans Mes commandes.',
    learn: 'Découvrez comment',
    howKicker: 'Sept étapes claires',
    login: 'Ouvrir mon compte', authEntry: 'Connexion / Créer un compte', loginUnavailable: 'La connexion est temporairement indisponible', availableNow: 'Disponible sur le Web et Telegram',
    howTwoBody: 'Si la commande est éligible, le cashback progresse par étapes claires.',
    cashbackKicker: 'Un parcours clair', cashbackLead: 'Commencez dans Cashly et finalisez l’achat via votre lien dédié. Si la commande est éligible, suivez la progression du cashback dans votre compte.',
    cashbackStepThree: 'Attendez la mise à jour de la plateforme et la progression du cashback', processingNote: 'La mise à jour d’une commande peut prendre du temps avant que le cashback soit disponible.',
    withdrawalsLead: 'Choisissez USDT ou la recharge mobile lorsqu’ils sont disponibles, avec un retrait minimum actuel de 5,00 $.',
    ecosystemTitle: 'Telegram + Web', ecosystemLead: 'Cashly est disponible sur le Web et Telegram — deux façons d’accéder à la même plateforme Cashly.',
    faqTwoA: 'Commencez dans Cashly et finalisez la commande via votre lien dédié. Après l’achat, attendez la mise à jour de la plateforme ; si elle est éligible, le cashback progresse par étapes.',
    faqThreeA: 'La commande et le cashback passent par plusieurs étapes avant disponibilité ; le cashback peut donc être confirmé avant de devenir retirable.',
    faqFiveA: 'Non. Cashly est disponible sur le Web et Telegram, deux interfaces pour la même plateforme Cashly.',
    finalLead: 'Commencez votre expérience Cashly sur le Web ou Telegram.',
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

const localeStorageKey = 'cashly_public_locale'

/** Presentation hint only; authenticated customer locale still comes from /api/me. */
export function storedPublicLocale(): PublicLocale | null {
  try {
    const value = window.localStorage.getItem(localeStorageKey)
    return supportedLocales.includes(value as PublicLocale) ? value as PublicLocale : null
  } catch { return null }
}

export function persistPublicLocale(locale: PublicLocale): void {
  try { window.localStorage.setItem(localeStorageKey, locale) } catch { /* Preference storage is optional. */ }
}

export function localeDirection(locale: PublicLocale): 'rtl' | 'ltr' {
  return locale === 'ar' ? 'rtl' : 'ltr'
}

export function publicText(locale: PublicLocale, key: TranslationKey): string {
  return translations[locale][key]
}
