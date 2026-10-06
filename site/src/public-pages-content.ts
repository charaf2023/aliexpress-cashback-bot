import type { PublicLocale } from './i18n.ts'
import { publicSiteConfig } from './config.ts'

const currentMinimumWithdrawal = `$${publicSiteConfig.currentMinimumWithdrawalUsd}`
const currentMinimumWithdrawalFrench = `${publicSiteConfig.currentMinimumWithdrawalUsd.replace('.', ',')} $`

export const publicRoutes = [
  '/', '/how-it-works', '/cashback', '/withdrawals', '/faq', '/about',
  '/deals', '/activity', '/support', '/privacy', '/terms',
] as const

export type PublicRoute = typeof publicRoutes[number]
export type PageIcon = 'bag' | 'cashback' | 'wallet' | 'history' | 'globe' | 'telegram' | 'shield' | 'sparkle'

export interface ContentCard {
  title: string
  body: string
  icon: PageIcon
}

export interface FaqEntry {
  question: string
  answer: string
}

export interface PublicPageCopy {
  metaTitle: string
  metaDescription: string
  kicker: string
  title: string
  lead: string
  cards: ContentCard[]
  note?: string
  channel?: 'bot' | 'deals' | 'activity' | 'official'
  channelLabel?: string
  legalPlaceholder?: string
  faq?: FaqEntry[]
}

export interface NavigationCopy {
  home: string
  how: string
  cashback: string
  withdrawals: string
  faq: string
  deals: string
  activity: string
  about: string
  support: string
  privacy: string
  terms: string
  explore: string
  company: string
  customerRules: string
  searchFaq: string
  noFaqResults: string
  backHome: string
  openChannel: string
  openBot: string
}

interface PublicContent {
  navigation: NavigationCopy
  pages: Record<Exclude<PublicRoute, '/'>, PublicPageCopy>
  notFound: { title: string; lead: string }
}

const ar: PublicContent = {
  navigation: {
    home: 'الرئيسية', how: 'كيف يعمل Cashly', cashback: 'الكاش باك', withdrawals: 'السحوبات', faq: 'الأسئلة',
    deals: 'العروض', activity: 'النشاط', about: 'عن Cashly', support: 'الدعم', privacy: 'الخصوصية', terms: 'قواعد الاستخدام',
    explore: 'استكشف', company: 'الثقة والمساعدة', customerRules: 'الخصوصية والقواعد', searchFaq: 'ابحث في الأسئلة',
    noFaqResults: 'لا توجد إجابة مطابقة. يمكنك التواصل مع الدعم عبر بوت Cashly.', backHome: 'العودة إلى الرئيسية',
    openChannel: 'فتح القناة', openBot: 'فتح بوت Cashly',
  },
  pages: {
    '/how-it-works': {
      metaTitle: 'كيف يعمل Cashly | تسوّق واربح كاش باك',
      metaDescription: 'تعرّف على خطوات التسوق عبر رابط Cashly المتتبّع في AliExpress، متابعة الكاش باك وسحب الرصيد المتاح.',
      kicker: 'رحلة واضحة من البداية إلى السحب', title: 'كيف يعمل Cashly؟',
      lead: 'Cashly يساعدك على بدء التسوق عبر رابط AliExpress متتبّع، ثم يعرض لك معلومات الطلب والكاش باك المؤهل بطريقة بسيطة.',
      cards: [
        { icon: 'bag', title: 'تسوّق عبر Cashly', body: 'افتح AliExpress من خلال رابط Cashly المتتبّع، ثم أكمل طلبك كالمعتاد.' },
        { icon: 'sparkle', title: 'أكمل الشراء على AliExpress', body: 'اختيار المنتجات والدفع وإتمام الطلب يتم داخل AliExpress. Cashly لا ينشئ عملية الشراء نيابةً عنك.' },
        { icon: 'history', title: 'يتعرّف Cashly على الطلب', body: 'يحاول Cashly اكتشاف الطلبات المؤهلة اعتماداً على معلومات التتبع التي يرسلها المزوّد. قد يستغرق ظهور الطلب بعض الوقت.' },
        { icon: 'cashback', title: 'يتقدّم الكاش باك', body: 'تتغير حالة الكاش باك وفق معلومات المزوّد ومعالجة الطلب. لا يعني ظهور الطلب أن الكاش باك أصبح قابلاً للسحب فوراً.' },
        { icon: 'shield', title: 'يصبح الرصيد متاحاً', body: 'عندما يستوفي الطلب الشروط وتكتمل المعالجة اللازمة، يظهر الكاش باك المؤهل ضمن رصيدك المتاح.' },
        { icon: 'wallet', title: 'اسحب وفق قواعد Cashly', body: 'عند بلوغ الحد الأدنى، يمكنك سحب كامل الرصيد المتاح باستخدام إحدى الطرق المعروضة وقت الطلب.' },
      ],
      note: 'ليست كل عملية شراء مؤهلة تلقائياً. يعتمد الاستحقاق على التتبع وشروط العرض والنتيجة التي يرسلها المزوّد.',
    },
    '/cashback': {
      metaTitle: 'الكاش باك في Cashly | شرح واضح',
      metaDescription: 'ما هو الكاش باك، كيف يتتبعه Cashly، لماذا قد يتأخر، ومتى يصبح متاحاً للسحب.',
      kicker: 'افهم رصيدك بوضوح', title: 'كيف يعمل الكاش باك؟',
      lead: 'الكاش باك هو جزء محتمل من قيمة مشتريات مؤهلة يبدأها العميل عبر مسار Cashly المتتبّع. الاستحقاق النهائي يعتمد على معلومات المزوّد.',
      cards: [
        { icon: 'cashback', title: 'ما هو الكاش باك؟', body: 'قيمة قد تُسجّل لصالحك عندما يبدأ طلب مؤهل عبر رابط Cashly المتتبّع ويؤكده المزوّد وفق شروطه.' },
        { icon: 'history', title: 'كيف يتم التتبع؟', body: 'يحمل رابط التسوق معلومات تتبع تساعد Cashly على ربط الطلب المؤهل بحسابك دون أن يتولى Cashly عملية الدفع.' },
        { icon: 'sparkle', title: 'لماذا لا يظهر فوراً؟', body: 'قد يحتاج المزوّد وقتاً لإرسال بيانات الطلب. لذلك قد يتأخر ظهوره بعد الشراء.' },
        { icon: 'shield', title: 'لماذا لا يكون متاحاً فوراً؟', body: 'يحتاج الطلب إلى المعالجة والتحقق من حالته وأهليته. خلال ذلك يبقى الكاش باك غير متاح للسحب.' },
        { icon: 'bag', title: 'متى لا يتأهل الطلب؟', body: 'قد لا يتأهل إذا لم يبدأ عبر المسار المتتبّع، أو لم تنطبق شروط العرض، أو ألغِي أو رُفض وفق نتيجة المزوّد.' },
        { icon: 'wallet', title: 'متى يصبح قابلاً للسحب؟', body: 'يصبح الكاش باك ضمن الرصيد المتاح فقط بعد اكتمال المراحل المطلوبة وفق المعلومات الموثوقة لدى Cashly.' },
        { icon: 'history', title: 'قواعد الربح التاريخية', body: 'يبقى كل كاش باك مرتبطاً بنسبة وقواعد الاستحقاق التي سُجّلت عند إنشائه؛ التغييرات اللاحقة لا تعيد حساب السجل القديم.' },
      ],
      note: 'Cashly لا يضمن كاش باك لكل طلب، ولا يغيّر نتيجة المزوّد لمجرد ظهور عملية الشراء في AliExpress.',
    },
    '/withdrawals': {
      metaTitle: 'سحب الكاش باك من Cashly',
      metaDescription: 'تعرف على الحد الأدنى الحالي وقاعدة سحب كامل الرصيد وطرق الدفع المتاحة في Cashly.',
      kicker: 'قواعد واضحة قبل الطلب', title: 'سحب رصيدك المتاح',
      lead: 'عندما يصبح لديك كاش باك متاح ويبلغ الحد الأدنى، يعرض Cashly طرق الدفع المتاحة ويقودك خلال طلب السحب.',
      cards: [
        { icon: 'wallet', title: `الحد الأدنى الحالي: ${currentMinimumWithdrawal}`, body: 'هذا هو الحد الأدنى الحالي لبدء السحب. قد تتغير القاعدة مستقبلاً، ويعرض Cashly القيمة السارية وقت الطلب.' },
        { icon: 'cashback', title: 'سحب كامل الرصيد', body: 'يسحب Cashly كامل رصيد الكاش باك المتاح في الطلب، وليس مبلغاً جزئياً يختاره العميل.' },
        { icon: 'sparkle', title: 'طرق دفع ديناميكية', body: 'تظهر لك الطرق المفعّلة والمتاحة وقت السحب. لا نعد بأن طريقة محددة ستبقى متاحة دائماً.' },
        { icon: 'bag', title: 'وجهات دفع متعددة عند الدعم', body: 'قد تسمح بعض الطرق بتوزيع المبلغ على أكثر من وجهة وفق القواعد المعروضة، لكن عنصر الكاش باك الواحد لا يُقسّم.' },
        { icon: 'history', title: 'متابعة الطلب والسجل', body: 'يحفظ Cashly تاريخ طلب السحب ومعالجته ونتيجته بطريقة مفهومة للعميل.' },
        { icon: 'shield', title: 'لا ترسل بياناتك خارج التدفق', body: 'استخدم خطوات Cashly الرسمية فقط ولا تنشر معلومات الدفع في القنوات العامة.' },
      ],
      note: 'تعرض واجهة Cashly القواعد والطرق الفعلية عند إنشاء الطلب، وهي المرجع العملي للسحب في ذلك الوقت.',
    },
    '/faq': {
      metaTitle: 'الأسئلة الشائعة والمساعدة | Cashly',
      metaDescription: 'إجابات واضحة عن التسوق عبر Cashly والكاش باك والطلبات والسحوبات والدعم.',
      kicker: 'إجابات مباشرة', title: 'كيف يمكننا مساعدتك؟',
      lead: 'ابحث في الأسئلة الأساسية قبل بدء التسوق أو السحب. إذا لم تجد الإجابة، تواصل مع الدعم من داخل بوت Cashly.',
      cards: [], channel: 'bot', channelLabel: 'التواصل مع الدعم عبر البوت',
      faq: [
        { question: 'ما هو Cashly؟', answer: 'Cashly يساعدك على بدء التسوق عبر روابط AliExpress متتبّعة، متابعة الكاش باك المؤهل، وسحب الرصيد عندما يصبح متاحاً.' },
        { question: 'كيف يعمل الكاش باك؟', answer: 'ابدأ من Cashly وافتح رابط التسوق المتتبّع ثم أكمل الشراء على AliExpress. إذا كان الطلب مؤهلاً وأكده المزوّد، يسجّل Cashly الكاش باك لحسابك.' },
        { question: 'كيف أتسوّق عبر Cashly؟', answer: 'استخدم زر التسوق داخل بوت Cashly أو المسار الرسمي المتتبّع، ثم انتقل إلى AliExpress وأكمل طلبك بشكل عادي.' },
        { question: 'لماذا لا أرى طلبي بعد؟', answer: 'قد يستغرق المزوّد وقتاً لإرسال بيانات الطلب. تأكد أنك بدأت عبر Cashly وانتظر مدة المعالجة الموضحة قبل التواصل مع الدعم.' },
        { question: 'لماذا الكاش باك غير متاح فوراً؟', answer: 'لأن الطلب يحتاج إلى المعالجة والتحقق من الحالة والأهلية. لا يصبح قابلاً للسحب بمجرد ظهور الطلب.' },
        { question: 'هل كل طلبات AliExpress مؤهلة؟', answer: 'لا. يعتمد ذلك على التتبع وشروط العرض ونتيجة المزوّد. Cashly لا يضمن كاش باك لكل عملية شراء.' },
        { question: 'ما الحد الأدنى للسحب؟', answer: `الحد الأدنى الحالي هو ${currentMinimumWithdrawal}. يعرض Cashly القيمة السارية داخل واجهة السحب.` },
        { question: 'لماذا يسحب Cashly كامل الرصيد المتاح؟', answer: 'هذه هي قاعدة المنتج الحالية لتبسيط السحب والحفاظ على معالجة مالية واضحة. لا يمكن اختيار جزء من الرصيد المتاح.' },
        { question: 'كيف تعمل السحوبات؟', answer: 'عند توفر الحد الأدنى، اختر إحدى الطرق المعروضة واتبع الخطوات. ينشئ Cashly طلباً لكامل الرصيد المتاح ويتابع نتيجته.' },
        { question: 'ما طرق الدفع المدعومة؟', answer: 'الطرق ديناميكية وتظهر داخل Cashly عند السحب. لا نعتبر أي طريقة وعداً دائماً.' },
        { question: 'هل أحتاج إلى Telegram؟', answer: 'Telegram هو واجهة العميل المتاحة حالياً للتسوق والطلبات والكاش باك والسحب والدعم.' },
        { question: 'هل يمكنني استخدام Cashly من الموقع؟', answer: 'الموقع الحالي تعريفي. بوابة العميل على الويب ستستخدم لاحقاً نفس حساب Cashly، لكنها ليست مفعّلة بعد.' },
        { question: 'هل Cashly هو البائع؟', answer: 'لا. البائع وعملية الشراء موجودان على AliExpress. Cashly يوفر مسار تتبع وخدمة كاش باك مستقلة.' },
        { question: 'هل يعالج Cashly دفعة AliExpress؟', answer: 'لا. الدفع مقابل المنتجات يتم على AliExpress وفق وسائل وسياسات المنصة.' },
        { question: 'كيف أتواصل مع الدعم؟', answer: 'افتح بوت Cashly واختر الدعم، ثم اختر نوع المشكلة وأرسل وصفاً مختصراً. لا تنشر بيانات دفع حساسة في قنوات عامة.' },
        { question: 'ما اللغات المدعومة؟', answer: 'يدعم Cashly العربية والإنجليزية والفرنسية.' },
      ],
    },
    '/about': {
      metaTitle: 'عن Cashly | الوضوح والثقة',
      metaDescription: 'تعرف على دور Cashly ومبادئ الوضوح والخصوصية والدعم في تجربة الكاش باك.',
      kicker: 'منتج واحد عبر Telegram والويب', title: 'Cashly يجعل الكاش باك أوضح',
      lead: 'يساعد Cashly العملاء على التسوق عبر روابط AliExpress متتبّعة، متابعة الكاش باك المؤهل، وسحب الرصيد المتاح.',
      cards: [
        { icon: 'cashback', title: 'معلومات واضحة', body: 'نشرح معنى الرصيد وحالة الطلب بلغة العميل بعيداً عن المصطلحات التقنية الداخلية.' },
        { icon: 'wallet', title: 'قواعد سحب شفافة', body: 'نعرض الحد الأدنى والرصيد الذي سيُسحب والطرق المتاحة قبل تأكيد الطلب.' },
        { icon: 'globe', title: 'تجربة متعددة اللغات', body: 'العربية هي اللغة الافتراضية، مع دعم الإنجليزية والفرنسية.' },
        { icon: 'telegram', title: 'دعم حقيقي', body: 'يمكن للعميل فتح طلب دعم من البوت ومتابعة الرد في محادثته الخاصة.' },
        { icon: 'shield', title: 'خصوصية مقصودة', body: 'لا ننشر هوية العميل أو وجهة دفعه في نشاط Cashly العام.' },
        { icon: 'sparkle', title: 'نشاط حقيقي فقط', body: 'قناة النشاط مخصصة لأحداث حقيقية بصياغة عامة تحمي الخصوصية؛ لا نستخدم نشاطاً وهمياً.' },
      ], channel: 'official', channelLabel: 'متابعة أخبار Cashly الرسمية',
    },
    '/deals': {
      metaTitle: 'عروض Cashly', metaDescription: 'تابع عروض AliExpress وفرص التسوق المنشورة عبر قناة Cashly الرسمية للعروض.',
      kicker: 'فرص تسوق مختارة', title: 'العروض موجودة في قناة Cashly',
      lead: 'ننشر العروض والقسائم وفترات التخفيض وروابط التسوق المناسبة عبر قناة Cashly للعروض.',
      cards: [
        { icon: 'sparkle', title: 'عروض وقسائم', body: 'تابع الفرص المنشورة من Cashly، واقرأ شروط العرض قبل الشراء.' },
        { icon: 'bag', title: 'ابدأ من رابط Cashly', body: 'عندما تريد الاستفادة من الكاش باك، استخدم مسار Cashly المتتبّع قبل إتمام طلبك على AliExpress.' },
        { icon: 'shield', title: 'لا توجد عروض وهمية هنا', body: 'لا ينشئ الموقع صفقات أو أسعاراً تجريبية. المحتوى الحالي موجود في القناة الرسمية للعروض.' },
      ], channel: 'deals', channelLabel: 'فتح قناة Cashly للعروض',
    },
    '/activity': {
      metaTitle: 'نشاط Cashly الحقيقي', metaDescription: 'تعرف على قناة نشاط Cashly العامة المصممة لإظهار نشاط حقيقي مع حماية خصوصية العملاء.',
      kicker: 'ثقة دون كشف الهوية', title: 'شاهد نشاط Cashly الحقيقي',
      lead: 'تنشر قناة النشاط إشعارات عامة ومختصرة عن كاش باك وسحوبات حقيقية مؤهلة، دون عرض معلومات العميل.',
      cards: [
        { icon: 'cashback', title: 'أحداث حقيقية', body: 'لا ينشر Cashly نشاطاً تجريبياً أو مختلقاً على أنه نشاط عميل.' },
        { icon: 'shield', title: 'خصوصية آمنة', body: 'لا تُعرض الأسماء أو أرقام Telegram أو الطلبات أو الهواتف أو المحافظ أو وجهات الدفع.' },
        { icon: 'history', title: 'صياغة بسيطة', body: 'تبقى الرسالة عامة ولا تكشف حالات المعالجة الداخلية أو توقيتات مالية حساسة.' },
      ], channel: 'activity', channelLabel: 'فتح قناة نشاط Cashly',
    },
    '/support': {
      metaTitle: 'الدعم والتواصل | Cashly', metaDescription: 'تواصل مع فريق Cashly بأمان من خلال نظام الدعم داخل البوت.',
      kicker: 'المساعدة تبدأ من البوت', title: 'تواصل مع دعم Cashly',
      lead: 'افتح بوت Cashly واختر الدعم، ثم حدّد نوع المشكلة وأرسل وصفاً مختصراً. تصلك ردود الفريق في محادثتك الخاصة.',
      cards: [
        { icon: 'bag', title: 'مشكلة في طلب', body: 'اشرح متى بدأت التسوق عبر Cashly وما الذي لا يظهر لديك، دون نشر بيانات حساسة.' },
        { icon: 'cashback', title: 'مشكلة في الكاش باك', body: 'اذكر المشكلة بشكل واضح وسيطّلع الفريق على المعلومات اللازمة داخل النظام.' },
        { icon: 'wallet', title: 'مشكلة في السحب', body: 'استخدم تذكرة الدعم الخاصة، ولا ترسل وجهة الدفع في قناة أو مجموعة عامة.' },
        { icon: 'shield', title: 'محادثة خاصة ومنظمة', body: 'العميل لا ينضم إلى مساحة عمل فريق الدعم الخاصة. ينقل البوت الرسائل إلى التذكرة الصحيحة بأمان.' },
      ], channel: 'bot', channelLabel: 'فتح الدعم في بوت Cashly',
      note: 'الدعم عبر الويب سيأتي مع بوابة العميل. حالياً استخدم بوت Cashly حتى لا تضيع رسالتك.',
    },
    '/privacy': {
      metaTitle: 'الخصوصية | Cashly', metaDescription: 'هيكل سياسة خصوصية Cashly وشرح البيانات المستخدمة لتقديم الحساب والكاش باك والدعم.',
      kicker: 'بيانات أقل، غرض أوضح', title: 'خصوصيتك في Cashly',
      lead: 'تصف هذه الصفحة أنواع البيانات التي يستخدمها Cashly لتشغيل الخدمة. لا نطلب رقم هاتف Telegram لتسجيل الدخول في هذه المرحلة.',
      cards: [
        { icon: 'shield', title: 'هوية حساب Cashly', body: 'نحتفظ بمعرّف داخلي للحساب لربط الطلبات والكاش باك والسحوبات والدعم بنفس العميل.' },
        { icon: 'telegram', title: 'هوية Telegram', body: 'عند استخدام البوت أو تسجيل الدخول مستقبلاً، نستخدم معرّف Telegram الموثق لربطك بحساب Cashly نفسه. اسم المستخدم أو الاسم الظاهر ليس سلطة الهوية.' },
        { icon: 'shield', title: 'هوية Google', body: 'عند اختيار تسجيل الدخول عبر Google، نستخدم المعرّف الثابت والموثّق من Google. البريد الإلكتروني والاسم لا يُستخدمان لربط حسابات Cashly تلقائيًا.' },
        { icon: 'globe', title: 'تفضيل اللغة', body: 'نحفظ اختيار العربية أو الإنجليزية أو الفرنسية لتقديم الواجهة والإشعارات باللغة المناسبة.' },
        { icon: 'history', title: 'معلومات الطلب والكاش باك', body: 'نستخدم المعلومات اللازمة لتتبع الطلبات المؤهلة وحساب الكاش باك وعرض السجل وحماية الدقة المالية.' },
        { icon: 'wallet', title: 'السحب والدفع', body: 'نستخدم بيانات وجهة الدفع عند الحاجة لتنفيذ السحب. لا نعرضها في صفحات الموقع العامة أو قناة النشاط.' },
        { icon: 'bag', title: 'الدعم', body: 'نحتفظ برسائل التذكرة والمعلومات الضرورية لحل المشكلة ومنع خلط المحادثات بين العملاء.' },
        { icon: 'sparkle', title: 'جلسات الويب المستقبلية', body: 'عند تفعيل تسجيل الويب، ستُستخدم جلسات آمنة ومحددة المدة. لا تُخزّن السلطة المالية أو بيانات الرصيد داخل ملف تعريف الارتباط.' },
        { icon: 'shield', title: 'المشاركة والاحتفاظ', body: 'تُشارك البيانات فقط مع الخدمات اللازمة للتشغيل وبالقدر المطلوب. يجب استكمال مدد الاحتفاظ وحقوق الطلبات قبل الإطلاق القانوني النهائي.' },
      ],
      legalPlaceholder: 'مطلوب قبل الإطلاق: اعتماد اسم الجهة القانونية المسؤولة، وسيلة تواصل للخصوصية، مدد الاحتفاظ، الأساس القانوني، حقوق المستخدمين وآلية ممارسة هذه الحقوق.',
    },
    '/terms': {
      metaTitle: 'قواعد استخدام Cashly', metaDescription: 'القواعد الأساسية للتسوق المتتبّع وأهلية الكاش باك والسحوبات واستخدام خدمة Cashly.',
      kicker: 'قواعد عميل واضحة', title: 'شروط وقواعد استخدام Cashly',
      lead: 'هذا الهيكل يشرح قواعد المنتج الحالية بلغة مباشرة. يجب أن يراجعه المشغّل والمستشار القانوني قبل اعتماده كاتفاق نهائي.',
      cards: [
        { icon: 'bag', title: 'دور Cashly', body: 'Cashly خدمة مستقلة تساعد على بدء التسوق عبر روابط AliExpress متتبّعة ومتابعة الكاش باك. Cashly ليس البائع ولا يعالج ثمن المنتجات.' },
        { icon: 'history', title: 'التتبع والأهلية', body: 'يجب بدء التسوق عبر مسار Cashly الرسمي. ظهور الطلب أو الشراء على AliExpress لا يضمن الأهلية أو قيمة الكاش باك.' },
        { icon: 'cashback', title: 'الكاش باك', body: 'يعتمد الاستحقاق على معلومات المزوّد وشروط العرض. قد يتأخر أو يُلغى أو يُعكس عندما تدل البيانات الموثوقة على ذلك.' },
        { icon: 'wallet', title: 'السحوبات', body: 'يطبق الحد الأدنى والقواعد والطرق الظاهرة وقت الطلب. القاعدة الحالية هي سحب كامل الرصيد المتاح.' },
        { icon: 'shield', title: 'مسؤولية العميل', body: 'يجب استخدام الحساب والمسارات الرسمية وتقديم معلومات صحيحة وحماية الوصول إلى Telegram ووجهات الدفع.' },
        { icon: 'telegram', title: 'الدعم', body: 'تذكرة الدعم تساعد على التحقيق والتواصل، لكنها لا تغيّر السجل المالي أو نتيجة المزوّد تلقائياً.' },
        { icon: 'sparkle', title: 'توفر الخدمة', body: 'قد تتأثر الخدمة مؤقتاً بتوفر Telegram أو AliExpress أو البنية التقنية. الأولوية هي حماية صحة البيانات المالية.' },
        { icon: 'globe', title: 'تحديث القواعد', body: 'قد تتغير قواعد مستقبلية بإصدارات جديدة. تبقى السجلات التاريخية مرتبطة بالقواعد الموثقة عند إنشائها حيث ينطبق ذلك.' },
      ],
      legalPlaceholder: 'مطلوب قبل الإطلاق: اسم الجهة المتعاقدة، تاريخ النفاذ، القانون والاختصاص، قواعد العمر/الأهلية، حدود المسؤولية، الإنهاء، تسوية النزاعات ووسيلة التواصل القانونية.',
    },
  },
  notFound: { title: 'الصفحة غير موجودة', lead: 'قد يكون الرابط غير صحيح أو تغيّر مسار الصفحة. ارجع إلى الصفحة الرئيسية لاستكشاف Cashly.' },
}

const en: PublicContent = {
  navigation: {
    home: 'Home', how: 'How it works', cashback: 'Cashback', withdrawals: 'Withdrawals', faq: 'FAQ', deals: 'Deals',
    activity: 'Activity', about: 'About', support: 'Support', privacy: 'Privacy', terms: 'Customer rules', explore: 'Explore',
    company: 'Trust & help', customerRules: 'Privacy & rules', searchFaq: 'Search the FAQ',
    noFaqResults: 'No matching answer. You can contact support through the Cashly bot.', backHome: 'Back to home',
    openChannel: 'Open channel', openBot: 'Open Cashly bot',
  },
  pages: {
    '/how-it-works': {
      metaTitle: 'How Cashly works | Shop and earn cashback', metaDescription: 'Learn how to open AliExpress through Cashly tracking, follow eligible cashback, and withdraw available balance.',
      kicker: 'A clear journey from shopping to withdrawal', title: 'How does Cashly work?',
      lead: 'Cashly helps you start shopping through a tracked AliExpress link and understand eligible orders and cashback in simple language.',
      cards: [
        { icon: 'bag', title: 'Shop through Cashly', body: 'Open AliExpress through the Cashly tracked link, then complete your order as usual.' },
        { icon: 'sparkle', title: 'Complete the purchase on AliExpress', body: 'Product selection, checkout, and payment happen on AliExpress. Cashly does not create the purchase for you.' },
        { icon: 'history', title: 'Cashly discovers the order', body: 'Cashly attempts to discover eligible orders using tracking information sent by the provider. Appearance may take time.' },
        { icon: 'cashback', title: 'Cashback progresses', body: 'Cashback changes according to provider information and order processing. A visible order is not necessarily withdrawable yet.' },
        { icon: 'shield', title: 'Balance becomes available', body: 'After the required processing and eligibility checks, qualifying cashback appears in your available balance.' },
        { icon: 'wallet', title: 'Withdraw under Cashly rules', body: 'Once the minimum is reached, withdraw the full available balance using a method shown at request time.' },
      ], note: 'Not every purchase qualifies automatically. Eligibility depends on tracking, offer terms, and the provider result.',
    },
    '/cashback': {
      metaTitle: 'Cashback with Cashly | A clear guide', metaDescription: 'Understand cashback tracking, delays, eligibility, availability, and historical earning rules.',
      kicker: 'Understand your balance', title: 'How does cashback work?',
      lead: 'Cashback is a potential return from an eligible purchase started through Cashly tracking. Final eligibility depends on provider information.',
      cards: [
        { icon: 'cashback', title: 'What is cashback?', body: 'A value that may be recorded for you when an eligible order starts through Cashly tracking and is supported by provider data.' },
        { icon: 'history', title: 'How is it tracked?', body: 'The shopping link carries tracking information that helps Cashly associate an eligible order with your account. Cashly does not process checkout.' },
        { icon: 'sparkle', title: 'Why is it not instant?', body: 'The provider may need time to send order data, so an order may not appear immediately after purchase.' },
        { icon: 'shield', title: 'Why is it temporarily unavailable?', body: 'The order needs processing and eligibility checks before cashback can become withdrawable.' },
        { icon: 'bag', title: 'Why might an order not qualify?', body: 'Tracking may be missing, offer terms may not apply, or the order may be cancelled or rejected based on provider information.' },
        { icon: 'wallet', title: 'When is it withdrawable?', body: 'Cashback enters the available balance only after the required stages are supported by authoritative information.' },
        { icon: 'history', title: 'Historical earning rules', body: 'Each cashback item keeps the earning share and rules recorded when it was created; later changes do not recalculate old history.' },
      ], note: 'Cashly cannot guarantee cashback for every order and does not override the provider result because a purchase appears on AliExpress.',
    },
    '/withdrawals': {
      metaTitle: 'Withdraw cashback from Cashly', metaDescription: 'Learn the current minimum, full-balance rule, dynamic payout methods, and withdrawal history behavior.',
      kicker: 'Know the rules before requesting', title: 'Withdraw your available balance',
      lead: 'When available cashback reaches the minimum, Cashly shows the enabled payout methods and guides you through the request.',
      cards: [
        { icon: 'wallet', title: `Current minimum: ${currentMinimumWithdrawal}`, body: 'This is the current minimum. It may change later, and Cashly shows the effective value when you request a withdrawal.' },
        { icon: 'cashback', title: 'Full available balance', body: 'Cashly withdraws the full available cashback balance rather than a customer-selected partial amount.' },
        { icon: 'sparkle', title: 'Dynamic payout methods', body: 'Only enabled methods are displayed at request time. No particular method is promised permanently.' },
        { icon: 'bag', title: 'Multiple destinations where supported', body: 'Some methods may support distributing a payout across destinations, but an individual cashback item is never split.' },
        { icon: 'history', title: 'Request and outcome history', body: 'Cashly records the withdrawal request, processing history, and outcome in customer-friendly language.' },
        { icon: 'shield', title: 'Keep payout data private', body: 'Use only official Cashly flows and never publish payout details in public channels.' },
      ], note: 'The Cashly withdrawal screen is the practical source for the effective rules and methods at request time.',
    },
    '/faq': {
      metaTitle: 'FAQ and help | Cashly', metaDescription: 'Clear answers about shopping through Cashly, orders, cashback, withdrawals, Telegram, and support.',
      kicker: 'Direct answers', title: 'How can we help?', lead: 'Search the essentials before shopping or withdrawing. If your question remains, contact support through the Cashly bot.',
      cards: [], channel: 'bot', channelLabel: 'Contact support in the bot',
      faq: [
        { question: 'What is Cashly?', answer: 'Cashly helps you start shopping through tracked AliExpress links, follow eligible cashback, and withdraw balance when it becomes available.' },
        { question: 'How does cashback work?', answer: 'Start in Cashly, open the tracked shopping link, and complete checkout on AliExpress. If the order qualifies and provider information supports it, Cashly records cashback for your account.' },
        { question: 'How do I shop through Cashly?', answer: 'Use the shopping action in the Cashly bot or the official tracked route, then move to AliExpress and complete the order normally.' },
        { question: "Why can't I see my order yet?", answer: 'Provider order data can take time to arrive. Confirm that you started through Cashly and allow the stated processing period before contacting support.' },
        { question: "Why isn't cashback immediately available?", answer: 'The order needs processing and eligibility checks. Cashback does not become withdrawable merely because the order appears.' },
        { question: 'Does every AliExpress order qualify?', answer: 'No. Eligibility depends on tracking, offer conditions, and the provider result. Cashly cannot guarantee cashback for every purchase.' },
        { question: 'What is the minimum withdrawal?', answer: `The current minimum is ${currentMinimumWithdrawal}. Cashly shows the effective minimum inside the withdrawal flow.` },
        { question: 'Why does Cashly withdraw the full available balance?', answer: 'This is the current product rule, designed to keep requests and financial processing clear. A partial available-balance amount cannot be selected.' },
        { question: 'How do withdrawals work?', answer: 'Once you reach the minimum, select an available method and follow the steps. Cashly creates a request for the full available balance and tracks its outcome.' },
        { question: 'Which payout methods are supported?', answer: 'Methods are dynamic and are displayed inside Cashly at withdrawal time. No method is a permanent promise.' },
        { question: 'Do I need Telegram?', answer: 'Telegram is the currently available customer interface for shopping, orders, cashback, withdrawals, language, and support.' },
        { question: 'Can I use Cashly on the website?', answer: 'The current website is informational. The future customer portal will use the same Cashly account, but it is not active yet.' },
        { question: 'Is Cashly the seller?', answer: 'No. The seller and purchase are on AliExpress. Cashly is an independent tracked-shopping and cashback service.' },
        { question: 'Does Cashly process my AliExpress payment?', answer: 'No. Product payment happens on AliExpress using its available methods and policies.' },
        { question: 'How do I contact support?', answer: 'Open the Cashly bot, choose Support, select the issue category, and send a concise description. Never publish sensitive payout data in a public channel.' },
        { question: 'What languages are supported?', answer: 'Cashly supports Arabic, English, and French.' },
      ],
    },
    '/about': {
      metaTitle: 'About Cashly | Clarity and trust', metaDescription: 'Learn how Cashly approaches cashback clarity, withdrawals, multilingual support, privacy, and real activity.',
      kicker: 'One product across Telegram and the web', title: 'Cashly makes cashback clearer',
      lead: 'Cashly helps customers shop through tracked AliExpress links, follow eligible cashback, and withdraw available balance.',
      cards: [
        { icon: 'cashback', title: 'Clear information', body: 'We explain balances and order meaning in customer language rather than internal technical vocabulary.' },
        { icon: 'wallet', title: 'Transparent withdrawal rules', body: 'We show the minimum, withdrawn balance, and available methods before confirmation.' },
        { icon: 'globe', title: 'Three-language experience', body: 'Arabic is the default, with complete English and French support.' },
        { icon: 'telegram', title: 'Real support', body: 'Customers can open a support request in the bot and receive staff replies in their private chat.' },
        { icon: 'shield', title: 'Privacy-conscious design', body: 'Customer identity and payout destinations are never shown in public Cashly activity.' },
        { icon: 'sparkle', title: 'Real activity only', body: 'The Activity channel is driven by genuine qualifying events. Cashly does not invent social proof.' },
      ], channel: 'official', channelLabel: 'Follow official Cashly news',
    },
    '/deals': {
      metaTitle: 'Cashly Deals', metaDescription: 'Follow AliExpress deals, coupons, and Cashly shopping opportunities through the official Deals channel.',
      kicker: 'Curated shopping opportunities', title: 'Deals live in the Cashly channel', lead: 'Cashly publishes deals, coupons, major sale periods, and useful shopping routes in its Deals channel.',
      cards: [
        { icon: 'sparkle', title: 'Deals and coupons', body: 'Review opportunities published by Cashly and read the offer conditions before purchasing.' },
        { icon: 'bag', title: 'Start through Cashly', body: 'When seeking cashback, use the official Cashly tracked flow before completing your AliExpress order.' },
        { icon: 'shield', title: 'No invented deals', body: 'This page does not manufacture demo prices or promotions. Current deal content lives in the official channel.' },
      ], channel: 'deals', channelLabel: 'Open Cashly Deals',
    },
    '/activity': {
      metaTitle: 'Real Cashly activity', metaDescription: 'Visit the privacy-safe Cashly Activity channel for genuine cashback and withdrawal activity.',
      kicker: 'Trust without exposing identity', title: 'See real Cashly activity', lead: 'The Activity channel publishes brief generic messages for genuine qualifying cashback and withdrawal events without identifying customers.',
      cards: [
        { icon: 'cashback', title: 'Genuine events', body: 'Cashly never publishes demo or invented activity as customer activity.' },
        { icon: 'shield', title: 'Privacy-safe', body: 'Names, Telegram IDs, orders, phones, wallets, payout destinations, and payment methods are not disclosed.' },
        { icon: 'history', title: 'Simple public wording', body: 'Messages stay generic and do not reveal internal lifecycle states or precise financial timestamps.' },
      ], channel: 'activity', channelLabel: 'Open Cashly Activity',
    },
    '/support': {
      metaTitle: 'Contact and support | Cashly', metaDescription: 'Contact Cashly safely through the support system inside the customer bot.',
      kicker: 'Help starts in the bot', title: 'Contact Cashly support', lead: 'Open the Cashly bot, choose Support, select the issue type, and send a concise description. Staff replies return to your private chat.',
      cards: [
        { icon: 'bag', title: 'Order issue', body: 'Explain when you started through Cashly and what is missing, without posting sensitive details publicly.' },
        { icon: 'cashback', title: 'Cashback issue', body: 'Describe the problem clearly so staff can review the necessary information in the support system.' },
        { icon: 'wallet', title: 'Withdrawal issue', body: 'Use the private support ticket and never send payout destinations in a public channel or group.' },
        { icon: 'shield', title: 'Private and organized', body: 'Customers never join the private staff workspace. The bot maps messages to the correct ticket safely.' },
      ], channel: 'bot', channelLabel: 'Open support in the Cashly bot', note: 'Web support will arrive with the customer portal. Use the bot today so your message is not lost.',
    },
    '/privacy': {
      metaTitle: 'Privacy | Cashly', metaDescription: 'Cashly privacy structure and the data used for account identity, cashback, withdrawals, support, and future web sessions.',
      kicker: 'Less data, clearer purpose', title: 'Your privacy at Cashly', lead: 'This page describes the data categories Cashly uses to operate. Telegram phone numbers are not requested for login in this phase.',
      cards: [
        { icon: 'shield', title: 'Cashly account identity', body: 'An internal account identifier connects orders, cashback, withdrawals, and support to the same customer.' },
        { icon: 'telegram', title: 'Telegram identity', body: 'When using the bot or future web login, verified Telegram identity links to the same Cashly user. Username and display name are not identity authority.' },
        { icon: 'shield', title: 'Google identity', body: 'When Google sign-in is used, Cashly relies on Google’s verified stable subject. Email and display name never automatically link Cashly accounts.' },
        { icon: 'globe', title: 'Language preference', body: 'Arabic, English, or French preference is stored to localize the interface and relevant notifications.' },
        { icon: 'history', title: 'Order and cashback information', body: 'Cashly uses the information necessary to track qualifying orders, calculate cashback, display history, and protect financial accuracy.' },
        { icon: 'wallet', title: 'Withdrawal and payout data', body: 'Payout destinations are used where required to process withdrawals and are never exposed on public website pages or Activity posts.' },
        { icon: 'bag', title: 'Support information', body: 'Ticket messages and necessary context are retained to resolve issues and prevent cross-customer message leakage.' },
        { icon: 'sparkle', title: 'Future web sessions', body: 'When web login is activated, secure expiring sessions will be used. Financial authority and balance data will not be stored in the cookie.' },
        { icon: 'shield', title: 'Sharing and retention', body: 'Data is shared only with services needed to operate and only as necessary. Final retention periods and user-right procedures require legal completion.' },
      ], legalPlaceholder: 'Required before launch: approve the legal controller name, privacy contact, retention periods, legal bases, user rights, and the process for exercising those rights.',
    },
    '/terms': {
      metaTitle: 'Cashly customer rules', metaDescription: 'Core rules for tracked shopping, cashback eligibility, withdrawals, and use of the Cashly service.',
      kicker: 'Clear customer rules', title: 'Cashly terms and customer rules', lead: 'This structure explains current product rules directly. The operator and legal adviser must review it before it becomes the final agreement.',
      cards: [
        { icon: 'bag', title: "Cashly's role", body: 'Cashly is an independent service for tracked AliExpress shopping and cashback information. Cashly is not the seller and does not process product payment.' },
        { icon: 'history', title: 'Tracking and eligibility', body: 'Shopping must start through an official Cashly route. An AliExpress purchase or visible order does not guarantee eligibility or value.' },
        { icon: 'cashback', title: 'Cashback', body: 'Eligibility depends on provider information and offer terms. Cashback may be delayed, cancelled, or reversed when authoritative data supports that outcome.' },
        { icon: 'wallet', title: 'Withdrawals', body: 'The effective minimum, rules, and methods displayed at request time apply. The current rule withdraws the full available balance.' },
        { icon: 'shield', title: 'Customer responsibility', body: 'Customers must use official routes, provide accurate information, and protect access to Telegram and payout destinations.' },
        { icon: 'telegram', title: 'Support', body: 'A support ticket helps investigation and communication but does not itself alter financial records or provider results.' },
        { icon: 'sparkle', title: 'Service availability', body: 'Telegram, AliExpress, or infrastructure outages may temporarily affect service. Financial correctness takes priority over availability.' },
        { icon: 'globe', title: 'Rule updates', body: 'Future rules may change through new versions. Historical records remain tied to documented rules at creation where applicable.' },
      ], legalPlaceholder: 'Required before launch: contracting entity, effective date, governing law and venue, age/eligibility rules, liability limits, termination, dispute resolution, and legal contact.',
    },
  },
  notFound: { title: 'Page not found', lead: 'The address may be incorrect or the page may have moved. Return home to explore Cashly.' },
}

const fr: PublicContent = {
  navigation: {
    home: 'Accueil', how: 'Comment ça marche', cashback: 'Cashback', withdrawals: 'Retraits', faq: 'FAQ', deals: 'Offres',
    activity: 'Activité', about: 'À propos', support: 'Assistance', privacy: 'Confidentialité', terms: 'Règles client', explore: 'Explorer',
    company: 'Confiance et aide', customerRules: 'Confidentialité et règles', searchFaq: 'Rechercher dans la FAQ',
    noFaqResults: 'Aucune réponse correspondante. Contactez l’assistance via le bot Cashly.', backHome: 'Retour à l’accueil',
    openChannel: 'Ouvrir le canal', openBot: 'Ouvrir le bot Cashly',
  },
  pages: {
    '/how-it-works': {
      metaTitle: 'Comment fonctionne Cashly | Achetez et gagnez du cashback', metaDescription: 'Découvrez le parcours AliExpress suivi par Cashly, le cashback éligible et le retrait du solde disponible.',
      kicker: 'Un parcours clair de l’achat au retrait', title: 'Comment fonctionne Cashly ?', lead: 'Cashly vous aide à commencer vos achats avec un lien AliExpress suivi et à comprendre simplement vos commandes et votre cashback éligibles.',
      cards: [
        { icon: 'bag', title: 'Achetez via Cashly', body: 'Ouvrez AliExpress avec le lien suivi de Cashly, puis terminez votre commande normalement.' },
        { icon: 'sparkle', title: 'Finalisez sur AliExpress', body: 'Le choix des produits, le paiement et la commande se font sur AliExpress. Cashly ne crée pas l’achat à votre place.' },
        { icon: 'history', title: 'Cashly détecte la commande', body: 'Cashly tente de détecter les commandes éligibles grâce aux informations de suivi du fournisseur. Leur apparition peut prendre du temps.' },
        { icon: 'cashback', title: 'Le cashback évolue', body: 'Le cashback évolue selon les informations du fournisseur et le traitement de la commande. Une commande visible n’est pas forcément retirable.' },
        { icon: 'shield', title: 'Le solde devient disponible', body: 'Après le traitement et les contrôles d’éligibilité nécessaires, le cashback admissible entre dans le solde disponible.' },
        { icon: 'wallet', title: 'Retirez selon les règles Cashly', body: 'Lorsque le minimum est atteint, retirez tout le solde disponible avec une méthode affichée au moment de la demande.' },
      ], note: 'Tous les achats ne sont pas automatiquement éligibles. L’éligibilité dépend du suivi, des conditions de l’offre et du résultat du fournisseur.',
    },
    '/cashback': {
      metaTitle: 'Le cashback avec Cashly | Guide clair', metaDescription: 'Comprenez le suivi du cashback, les délais, l’éligibilité, la disponibilité et les règles historiques.',
      kicker: 'Comprenez votre solde', title: 'Comment fonctionne le cashback ?', lead: 'Le cashback est un retour potentiel lié à un achat éligible commencé via le suivi Cashly. L’éligibilité finale dépend du fournisseur.',
      cards: [
        { icon: 'cashback', title: 'Qu’est-ce que le cashback ?', body: 'Une valeur peut être enregistrée lorsqu’une commande éligible commence via Cashly et est confirmée par les données du fournisseur.' },
        { icon: 'history', title: 'Comment est-il suivi ?', body: 'Le lien transporte des informations de suivi qui aident Cashly à associer une commande éligible à votre compte. Cashly ne traite pas le paiement.' },
        { icon: 'sparkle', title: 'Pourquoi n’est-il pas instantané ?', body: 'Le fournisseur peut mettre du temps à envoyer les données, donc la commande peut ne pas apparaître immédiatement.' },
        { icon: 'shield', title: 'Pourquoi reste-t-il indisponible ?', body: 'La commande doit être traitée et contrôlée avant que le cashback puisse devenir retirable.' },
        { icon: 'bag', title: 'Pourquoi une commande peut-elle échouer ?', body: 'Le suivi peut manquer, les conditions peuvent ne pas s’appliquer, ou la commande peut être annulée ou rejetée selon le fournisseur.' },
        { icon: 'wallet', title: 'Quand devient-il retirable ?', body: 'Le cashback rejoint le solde disponible uniquement lorsque les étapes requises sont appuyées par des informations fiables.' },
        { icon: 'history', title: 'Règles historiques', body: 'Chaque cashback conserve la part et les règles enregistrées lors de sa création ; les changements ultérieurs ne recalculent pas l’historique.' },
      ], note: 'Cashly ne garantit pas du cashback pour chaque commande et ne remplace pas le résultat du fournisseur.',
    },
    '/withdrawals': {
      metaTitle: 'Retirer son cashback Cashly', metaDescription: 'Découvrez le minimum actuel, le retrait intégral, les méthodes dynamiques et le suivi des retraits.',
      kicker: 'Des règles claires avant la demande', title: 'Retirez votre solde disponible', lead: 'Lorsque le cashback disponible atteint le minimum, Cashly affiche les méthodes activées et vous guide dans la demande.',
      cards: [
        { icon: 'wallet', title: `Minimum actuel : ${currentMinimumWithdrawalFrench}`, body: 'Il s’agit du minimum actuel. Il peut évoluer et Cashly affiche la valeur en vigueur lors de la demande.' },
        { icon: 'cashback', title: 'Solde disponible intégral', body: 'Cashly retire tout le solde cashback disponible et non un montant partiel choisi par le client.' },
        { icon: 'sparkle', title: 'Méthodes dynamiques', body: 'Seules les méthodes activées sont affichées au moment du retrait. Aucune méthode n’est promise définitivement.' },
        { icon: 'bag', title: 'Plusieurs destinations si pris en charge', body: 'Certaines méthodes peuvent répartir un paiement entre plusieurs destinations, mais un cashback individuel n’est jamais fractionné.' },
        { icon: 'history', title: 'Historique de la demande', body: 'Cashly conserve la demande, son traitement et son résultat dans un langage compréhensible.' },
        { icon: 'shield', title: 'Gardez vos données privées', body: 'Utilisez uniquement les parcours Cashly officiels et ne publiez jamais vos données de paiement.' },
      ], note: 'L’écran de retrait Cashly constitue la référence pratique pour les règles et méthodes en vigueur au moment de la demande.',
    },
    '/faq': {
      metaTitle: 'FAQ et aide | Cashly', metaDescription: 'Réponses sur les achats Cashly, les commandes, le cashback, les retraits, Telegram et l’assistance.',
      kicker: 'Des réponses directes', title: 'Comment pouvons-nous vous aider ?', lead: 'Recherchez les questions essentielles. Si vous ne trouvez pas la réponse, contactez l’assistance via le bot Cashly.',
      cards: [], channel: 'bot', channelLabel: 'Contacter l’assistance dans le bot',
      faq: [
        { question: 'Qu’est-ce que Cashly ?', answer: 'Cashly vous aide à commencer vos achats via des liens AliExpress suivis, à suivre le cashback éligible et à retirer le solde disponible.' },
        { question: 'Comment fonctionne le cashback ?', answer: 'Commencez dans Cashly, ouvrez le lien suivi et terminez l’achat sur AliExpress. Si la commande est éligible et confirmée par le fournisseur, Cashly enregistre le cashback.' },
        { question: 'Comment acheter via Cashly ?', answer: 'Utilisez l’action d’achat du bot Cashly ou le parcours suivi officiel, puis terminez la commande normalement sur AliExpress.' },
        { question: 'Pourquoi ma commande n’apparaît-elle pas ?', answer: 'Les données du fournisseur peuvent prendre du temps. Vérifiez que vous avez commencé via Cashly et attendez le délai indiqué avant de contacter l’assistance.' },
        { question: 'Pourquoi le cashback n’est-il pas disponible immédiatement ?', answer: 'La commande doit être traitée et contrôlée. Le cashback ne devient pas retirable simplement parce que la commande apparaît.' },
        { question: 'Toutes les commandes AliExpress sont-elles éligibles ?', answer: 'Non. L’éligibilité dépend du suivi, des conditions et du résultat du fournisseur. Cashly ne garantit pas chaque achat.' },
        { question: 'Quel est le retrait minimum ?', answer: `Le minimum actuel est de ${currentMinimumWithdrawalFrench}. Cashly affiche le minimum en vigueur dans le parcours de retrait.` },
        { question: 'Pourquoi retirer tout le solde disponible ?', answer: 'C’est la règle produit actuelle pour garder les demandes et le traitement financier clairs. Un montant partiel ne peut pas être choisi.' },
        { question: 'Comment fonctionnent les retraits ?', answer: 'Lorsque le minimum est atteint, choisissez une méthode affichée et suivez les étapes. Cashly crée une demande pour tout le solde disponible.' },
        { question: 'Quelles méthodes de paiement sont prises en charge ?', answer: 'Les méthodes sont dynamiques et affichées au moment du retrait. Aucune méthode n’est une promesse permanente.' },
        { question: 'Ai-je besoin de Telegram ?', answer: 'Telegram est actuellement l’interface client pour les achats, commandes, cashback, retraits, langue et assistance.' },
        { question: 'Puis-je utiliser Cashly sur le site ?', answer: 'Le site actuel est informatif. Le futur portail client utilisera le même compte Cashly, mais il n’est pas encore actif.' },
        { question: 'Cashly est-il le vendeur ?', answer: 'Non. Le vendeur et l’achat sont sur AliExpress. Cashly est un service indépendant de suivi et de cashback.' },
        { question: 'Cashly traite-t-il mon paiement AliExpress ?', answer: 'Non. Le paiement des produits est effectué sur AliExpress selon ses méthodes et politiques.' },
        { question: 'Comment contacter l’assistance ?', answer: 'Ouvrez le bot Cashly, choisissez Assistance, sélectionnez la catégorie et envoyez une description concise. Ne publiez jamais de données sensibles.' },
        { question: 'Quelles langues sont prises en charge ?', answer: 'Cashly prend en charge l’arabe, l’anglais et le français.' },
      ],
    },
    '/about': {
      metaTitle: 'À propos de Cashly | Clarté et confiance', metaDescription: 'Découvrez l’approche Cashly pour le cashback, les retraits, les langues, la confidentialité et l’activité réelle.',
      kicker: 'Un produit sur Telegram et le Web', title: 'Cashly rend le cashback plus clair', lead: 'Cashly aide les clients à acheter via des liens AliExpress suivis, suivre le cashback éligible et retirer le solde disponible.',
      cards: [
        { icon: 'cashback', title: 'Informations claires', body: 'Nous expliquons les soldes et commandes dans le langage du client plutôt qu’avec des termes techniques.' },
        { icon: 'wallet', title: 'Règles transparentes', body: 'Nous affichons le minimum, le solde retiré et les méthodes disponibles avant confirmation.' },
        { icon: 'globe', title: 'Trois langues', body: 'L’arabe est la langue par défaut, avec une prise en charge complète de l’anglais et du français.' },
        { icon: 'telegram', title: 'Une vraie assistance', body: 'Le client ouvre une demande dans le bot et reçoit les réponses dans sa conversation privée.' },
        { icon: 'shield', title: 'Confidentialité pensée', body: 'L’identité et les destinations de paiement ne sont jamais affichées dans l’activité publique.' },
        { icon: 'sparkle', title: 'Activité réelle uniquement', body: 'Le canal Activité est déclenché par des événements réellement éligibles. Cashly n’invente pas de preuve sociale.' },
      ], channel: 'official', channelLabel: 'Suivre les nouvelles officielles',
    },
    '/deals': {
      metaTitle: 'Offres Cashly', metaDescription: 'Suivez les offres AliExpress, coupons et opportunités Cashly dans le canal officiel des offres.',
      kicker: 'Opportunités sélectionnées', title: 'Les offres sont dans le canal Cashly', lead: 'Cashly publie des offres, coupons, grandes périodes de promotion et parcours d’achat utiles dans son canal Offres.',
      cards: [
        { icon: 'sparkle', title: 'Offres et coupons', body: 'Consultez les opportunités publiées et lisez les conditions avant l’achat.' },
        { icon: 'bag', title: 'Commencez via Cashly', body: 'Pour rechercher du cashback, utilisez le parcours Cashly suivi avant de terminer la commande AliExpress.' },
        { icon: 'shield', title: 'Aucune offre inventée', body: 'Cette page ne fabrique ni prix ni promotions de démonstration. Le contenu actuel se trouve dans le canal officiel.' },
      ], channel: 'deals', channelLabel: 'Ouvrir Cashly Offres',
    },
    '/activity': {
      metaTitle: 'Activité Cashly réelle', metaDescription: 'Consultez le canal Activité Cashly, respectueux de la vie privée, pour du cashback et des retraits réels.',
      kicker: 'La confiance sans révéler l’identité', title: 'Découvrez l’activité réelle de Cashly', lead: 'Le canal publie de courts messages génériques pour des événements réellement éligibles sans identifier les clients.',
      cards: [
        { icon: 'cashback', title: 'Événements authentiques', body: 'Cashly ne publie jamais une activité de démonstration comme activité client.' },
        { icon: 'shield', title: 'Respect de la vie privée', body: 'Noms, identifiants Telegram, commandes, téléphones, portefeuilles, destinations et méthodes de paiement ne sont pas divulgués.' },
        { icon: 'history', title: 'Formulation simple', body: 'Les messages restent génériques et ne révèlent ni états internes ni horaires financiers précis.' },
      ], channel: 'activity', channelLabel: 'Ouvrir Cashly Activité',
    },
    '/support': {
      metaTitle: 'Contact et assistance | Cashly', metaDescription: 'Contactez Cashly en toute sécurité avec le système d’assistance du bot client.',
      kicker: 'L’aide commence dans le bot', title: 'Contactez l’assistance Cashly', lead: 'Ouvrez le bot Cashly, choisissez Assistance, sélectionnez le problème et envoyez une description concise. Les réponses arrivent dans votre chat privé.',
      cards: [
        { icon: 'bag', title: 'Problème de commande', body: 'Indiquez quand vous avez commencé via Cashly et ce qui manque, sans publier de données sensibles.' },
        { icon: 'cashback', title: 'Problème de cashback', body: 'Décrivez clairement le problème afin que l’équipe examine les informations nécessaires dans le système.' },
        { icon: 'wallet', title: 'Problème de retrait', body: 'Utilisez le ticket privé et n’envoyez jamais une destination de paiement dans un canal public.' },
        { icon: 'shield', title: 'Privé et organisé', body: 'Les clients ne rejoignent jamais l’espace privé du personnel. Le bot associe chaque message au bon ticket.' },
      ], channel: 'bot', channelLabel: 'Ouvrir l’assistance dans le bot', note: 'L’assistance Web arrivera avec le portail client. Utilisez le bot aujourd’hui pour que votre message ne soit pas perdu.',
    },
    '/privacy': {
      metaTitle: 'Confidentialité | Cashly', metaDescription: 'Structure de confidentialité Cashly et données utilisées pour le compte, le cashback, les retraits, l’assistance et les sessions Web.',
      kicker: 'Moins de données, un objectif clair', title: 'Votre confidentialité chez Cashly', lead: 'Cette page décrit les catégories de données utilisées par Cashly. Le numéro de téléphone Telegram n’est pas demandé pour la connexion durant cette phase.',
      cards: [
        { icon: 'shield', title: 'Identité du compte Cashly', body: 'Un identifiant interne relie les commandes, le cashback, les retraits et l’assistance au même client.' },
        { icon: 'telegram', title: 'Identité Telegram', body: 'Le bot et la future connexion Web utilisent l’identité Telegram vérifiée pour retrouver le même client. Le nom et le pseudo ne font pas autorité.' },
        { icon: 'shield', title: 'Identité Google', body: 'Avec la connexion Google, Cashly utilise le sujet stable vérifié par Google. L’adresse e-mail et le nom ne relient jamais automatiquement des comptes Cashly.' },
        { icon: 'globe', title: 'Préférence linguistique', body: 'Le choix arabe, anglais ou français est conservé pour localiser l’interface et les notifications pertinentes.' },
        { icon: 'history', title: 'Commandes et cashback', body: 'Cashly utilise les informations nécessaires au suivi, au calcul du cashback, à l’historique et à l’exactitude financière.' },
        { icon: 'wallet', title: 'Retraits et paiement', body: 'Les destinations sont utilisées lorsque nécessaire au retrait et ne sont jamais exposées sur le site public ou dans le canal Activité.' },
        { icon: 'bag', title: 'Assistance', body: 'Les messages et le contexte nécessaire sont conservés pour résoudre le problème et éviter tout mélange entre clients.' },
        { icon: 'sparkle', title: 'Sessions Web à venir', body: 'Lorsque la connexion sera activée, des sessions sûres et limitées seront utilisées. Le cookie ne contiendra ni autorité financière ni solde.' },
        { icon: 'shield', title: 'Partage et conservation', body: 'Les données sont partagées uniquement avec les services nécessaires. Les durées et procédures relatives aux droits doivent être finalisées juridiquement.' },
      ], legalPlaceholder: 'Requis avant lancement : nom du responsable légal, contact confidentialité, durées de conservation, bases légales, droits des utilisateurs et procédure d’exercice.',
    },
    '/terms': {
      metaTitle: 'Règles client Cashly', metaDescription: 'Règles principales relatives aux achats suivis, à l’éligibilité du cashback, aux retraits et à l’utilisation de Cashly.',
      kicker: 'Des règles client claires', title: 'Conditions et règles Cashly', lead: 'Cette structure explique directement les règles actuelles. L’opérateur et un conseiller juridique doivent la valider avant l’accord final.',
      cards: [
        { icon: 'bag', title: 'Rôle de Cashly', body: 'Cashly est un service indépendant de parcours AliExpress suivis et de cashback. Cashly n’est pas le vendeur et ne traite pas le paiement des produits.' },
        { icon: 'history', title: 'Suivi et éligibilité', body: 'L’achat doit commencer via un parcours officiel Cashly. Une commande AliExpress visible ne garantit ni l’éligibilité ni la valeur.' },
        { icon: 'cashback', title: 'Cashback', body: 'L’éligibilité dépend du fournisseur et des conditions. Le cashback peut être retardé, annulé ou inversé lorsque les données fiables le justifient.' },
        { icon: 'wallet', title: 'Retraits', body: 'Le minimum, les règles et les méthodes affichés au moment de la demande s’appliquent. La règle actuelle retire tout le solde disponible.' },
        { icon: 'shield', title: 'Responsabilité du client', body: 'Le client doit utiliser les parcours officiels, fournir des informations exactes et protéger Telegram et ses destinations de paiement.' },
        { icon: 'telegram', title: 'Assistance', body: 'Un ticket permet l’enquête et la communication, mais ne modifie pas à lui seul les données financières ou le résultat du fournisseur.' },
        { icon: 'sparkle', title: 'Disponibilité du service', body: 'Telegram, AliExpress ou l’infrastructure peuvent être temporairement indisponibles. L’exactitude financière reste prioritaire.' },
        { icon: 'globe', title: 'Mises à jour', body: 'Les règles futures peuvent évoluer par versions. Les données historiques restent liées aux règles documentées lors de leur création lorsque cela s’applique.' },
      ], legalPlaceholder: 'Requis avant lancement : entité contractante, date d’effet, loi et juridiction, âge/éligibilité, limites de responsabilité, résiliation, litiges et contact légal.',
    },
  },
  notFound: { title: 'Page introuvable', lead: 'L’adresse est peut-être incorrecte ou la page a changé. Revenez à l’accueil pour découvrir Cashly.' },
}

const content: Record<PublicLocale, PublicContent> = { ar, en, fr }

export function publicContent(locale: PublicLocale): PublicContent {
  return content[locale]
}

export function normalizePublicPath(pathname: string): PublicRoute | null {
  const normalized = pathname !== '/' ? pathname.replace(/\/+$/, '') : '/'
  return (publicRoutes as readonly string[]).includes(normalized) ? normalized as PublicRoute : null
}
