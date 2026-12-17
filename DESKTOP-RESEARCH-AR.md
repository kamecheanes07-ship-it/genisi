# Genisi Ai Desktop — بحث المنتج وخطة البناء

**قرار النطاق:** نسخة سطح المكتب مشروع جديد داخل `desktop-app/`، وليست WebView لصفحة Genisi الحالية. لا تعدّل هذه الخطوة واجهة الويب أو تحميل المحادثات أو مصادقة التطبيق الحالي. المعاينة الأولى تنفّذ هيكل العمل المحلي والمحرر النصي ومزود OpenAI-compatible، ثم تُضاف أدوات الوكيل والمزامنة ضمن مراحل مراجعة مستقلة.

## ما تعلّمناه من المنتجات

| المنتج | مميزات جديرة بالاستلهام | حدود أو مخاطر نحتاج تفاديها | مصدر |
|---|---|---|---|
| **OpenAI Codex** | مهام/خيوط منفصلة حسب المشروع، مراجعة التغييرات والـdiff، worktrees لعزل المهام، تشغيل محلي/سحابي، وإمكانات أدوات/مهارات وأتمتة. | تكامل ChatGPT plan يتطلب مسار تسجيل دخول مدعوماً ولا يعني مشاركة كلمة مرور أو API key. يجب ألا ننفذ تكامل توكنات غير رسمي، ولا نخلط runtime السحابي مع المحلي. | [تطبيق Codex](https://openai.com/index/introducing-the-codex-app/) · [مصادقة Codex](https://developers.openai.com/codex/auth) |
| **Claude Code** | أدوات الوكيل حول ملفات المشروع والـterminal، MCP للأنظمة الخارجية، hooks للحواجز والاختبارات، skills قابلة لإعادة الاستخدام، ووكلاء/مهام خلفية متوازية. | hook/config كنص إرشادي ليس حداً أمنياً كافياً؛ يلزم فرض permissions في التطبيق نفسه، وتقليل صلاحيات كل أداة. عدد كبير من MCP يستهلك سياق النموذج ويزيد سطح الهجوم. | [نظرة Claude Code](https://code.claude.com/docs/en/overview) · [Hooks](https://code.claude.com/docs/en/hooks) · [التوسعة](https://code.claude.com/docs/en/features-overview) |
| **Manus Desktop / My Computer** | موافقة الوصول لمجلدات محلية، استعمال الطرفية والبرامج وموارد الجهاز، وربط عمل محلي بمهام/جدولة ومساعد متصل. | إعطاء shell أو تطبيقات وصولاً دائماً واسعاً خطر؛ الإذن يجب أن يكون لكل أمر أو محدداً بمجلد/مهمة، مع سجل وتوقف فوري. الأتمتة الرسومية والبعض من نماذج الخدمات قد يفشل. | [إعلان My Computer](https://manus.im/blog/manus-my-computer-desktop) · [Browser Operator](https://manus.im/docs/integrations/manus-browser-operator) |
| **OpenCode** | مشروع مفتوح متعدد المزودات (بما في ذلك نماذج محلية)، جلسات متعددة، MCP، skills، وكلاء مخصصون، plugins، وصلاحيات/تراجع. | اتساع الاختيارات لا يضمن توحيد جودة الأدوات وقد يحمّل المستخدم مسؤولية endpoint والحدود؛ يلزم كتالوج واضح واختبارات capability لكل مزود بدلاً من إظهار كل خاصية لكل نموذج. | [OpenCode](https://opencode.ai/) · [Providers](https://opencode.ai/docs/providers/) · [MCP](https://opencode.ai/docs/mcp-servers/) |
| **VS Code** | تحرير فعلي، مستكشف ملفات، terminal، Git/diffs، extensions، debugging، tests، ومرونة لوحة العمل. هذه أساس سطح المكتب، لا لوحة chat وحسب. | ننافس بالعمل المتكامل مع الموجود لا بإعادة اختراع نظام إضافات ضخم من اليوم الأول؛ اعتمد LSP ومصححات/طرفيات الجهاز عندما تكون مثبتة. | [المحرر والميزات الأساسية](https://code.visualstudio.com/docs/editing/getting-started/overview) · [ميزات التحرير](https://code.visualstudio.com/features/code-editing) |

الصور المرجعية التي راجعناها أظهرت قيمة مراجعة الـdiff بجوار المحادثة في Codex، والتوزيع بين مشروع/محرر/terminal ولوحة agent في نماذج OpenCode، ومسار اختيار المجلد المحلي في Manus. التصميم هنا يستخدم هذه **أنماط العمل** ولا ينسخ العلامات أو الصور.

## تصور Genisi Ai Desktop

- **سطح عمل واحد:** شريط مشاريع ومهام؛ مستكشف ملفات؛ محرر tabs؛ terminal/problems؛ نافذة diff مع Accept/Reject؛ لوحة chat/agent منفصلة.
- **وضع التشغيل بارز دائماً:** `محلي` افتراضياً، `خدمة ذاتية` (موفر تختاره)، و`Genisi Cloud` منفصل. لا انتقال خفي بين المحلي والسحابي، ولا يُرفع مجلد كامل من دون طلب ظاهر.
- **الوكيل المحلي:** inspect/search/read، خطة قبل التنفيذ، patch preview، apply/revert، run tests، `git status/diff`، ثم commit فقط بموافقة. كل tool call يعلن نطاق الملفات والأمر ويملك زر إلغاء.
- **مزودات عامة:** واجهة adapter موحدة، واكتشاف Ollama/LM Studio/vLLM محلياً؛ OpenAI-compatible للبقية؛ capability matrix لكل نموذج (tools, vision, context, streaming)، مع عدم اختراع دعم أدوات غير موجود.
- **ميزات تنافسية:** worktrees لكل مهمة، تعدد وكلاء مع صلاحيات منفصلة، MCP opt-in، skills محلية/مستودعية، hooks enforcement، سجل تغييرات، checkpoints، بحث داخل المشروع، اختبارات/مشاكل، وسمات prompting مختارة. الصور والملفات الحساسة تكون إرفاقاً صريحاً.
- **حسابات متمايزة:** حساب Genisi لتزامن المحادثات والإعدادات بعد موافقة المستخدم؛ مزود النموذج حساب/مصادقة مستقل؛ ChatGPT plan ربط منفصل اختياري لا يعطي Genisi كلمات مرور أو محادثات ChatGPT.

## تسجيل الدخول واستخدام الخطط

### Hugging Face / حساب Genisi السحابي

وثائق Hugging Face تتيح OAuth لصفحة Space بإضافة metadata مثل `hf_oauth: true`، وتوثق OAuth أوسع لتطبيق خارج Space. ينبغي تنفيذ callback /PKCE في خدمة موثوقة، التحقق من `state` والهوية، إنشاء `user_id` ثابت، ثم تزامن **مخزن جديد** للمحادثات/إعدادات Desktop من دون تغيير مسار المحادثات الحالي. احفظ أقل scope ممكن، ولا تطلب `write-repos` أو scopes غير لازمة لمجرد تسجيل المستخدم. وجود زر HF OAuth لا يفرض بحد ذاته منع الوصول للمجهولين؛ يجب أن تتحقق نقاط `/desktop/*` من الجلسة وتطبق rate limiting وملكية الصفوف. افصل schema الجديدة عن مخزن التطبيق القديم واختبر حساباً ضيفاً قبل أي ترحيل.

المصدر الرسمي: [Hugging Face Spaces OAuth](https://huggingface.co/docs/hub/spaces-oauth)؛ يشرح إعداد OAuth، وPKCE، و`SPACE_SIGNING_SECRET`، وscopes. **لم نفعّل هذا في Space الحالي** كي لا نغيّر سلوك الخدمة القائمة.

### ChatGPT / OpenAI

وثائق OpenAI الرسمية توثق تدفق open-source/local-hosted لتسجيل ديناميكي للمستخدم `dynamic_agent_client`، callback loopback على `127.0.0.1`، PKCE، `ext_agent_host_id` ثابت للمضيف، ثم client ID خاص بالحساب الذي يصدر بعد موافقة المستخدم. هذا يختلف عن التطبيقات التجارية المستضافة/المدفوعة التي تحتاج المرور بمسار الشريك التجريبي. يجب:

1. استخدام التدفق الرسمي فقط، بما فيه `state`, `nonce`, PKCE وتحقق توقيع ID token والجمهور/المصدر؛ لا scraping ولا التقاط cookies أو تروكنات ChatGPT Web.
2. فصل scopes الهوية عن scopes Responses API، وطلب استخدام الخطة بوضوح وموافقة صريحة.
3. إبقاء توكنات ChatGPT في التخزين الآمن على حاسوب المستخدم، وعدم تمريرها إلى خادم Genisi أو مزود آخر.
4. قصر الاستخدام على طلبات هذا التطبيق التي بدأها المستخدم/الأتمتة المصرح بها منه، واحترام حدود الاستهلاك والفصل وإلغاء التوكن؛ لا تجميع أو إعادة بيع الاستخدام.
5. استخدام `POST /v1/responses` مع `store:false` و`stream:true`، وعدم التحول تلقائياً إلى API billable إذا وصلت حدود خطة المستخدم.
6. توفير اختيار منفصل لمفتاح OpenAI API لمن يفضله؛ لا يوحى بأن API key يستهلك اشتراك ChatGPT.

المصادر: [OpenAI Sign in with ChatGPT quickstart](https://developers.openai.com/siwc/quickstart)، [تسجيل الدخول وPKCE](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)، [النماذج وResponses API](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)، و[الشروط الرسمية](https://openai.com/policies/sign-in-with-chatgpt-terms/). جرى تنفيذ واجهة OpenAI SIWC المحلية وفق التدفق الموثق؛ لكنها **غير مختبرة بحساب حقيقي**، ولا ينبغي تفعيل توزيعها قبل اختبار موافقات/تجديد/فصل الحساب، مراجعة OpenAI للشروط والتعامل مع حدود الخطة.

## التنازلات والمخاطر، مع علاجها

- **Electron أكبر من app shell متصفح:** نختاره للحصول على EXE مستقل ومكتبات Node المحلية؛ نعزل renderer (sandbox + contextIsolation + no Node integration)، ونمنع التنقل الخارجي، ونكشف واجهات IPC محددة فقط.
- **الأوامر المحلية ذات أثر حقيقي:** كل أمر يدوي يعرض أمره ومساره في نافذة تأكيد، مع مهلة ومخرجات محدودة؛ المرحلة القادمة تحتاج shell sandbox أعمق/قوائم سماح واختبارات عمليات حذف/شبكة.
- **بيانات النموذج:** مزود محلي لا يعني أن الملف المحلي يُرسل تلقائياً؛ الإرفاق الصريح فقط. مزود بعيد يرى نص الطلب/المرفقات التي يختارها المستخدم. نظهر وجهة المزود قبل إرسال الملفات.
- **مفتاح API:** حفظ مشفر عبر `safeStorage` عند توفره. لا تضع المفتاح في repo، ولا في command line، ولا في نص المحادثة.
- **حفظ/بحث الملفات:** حدود داخل workspace، إهمال symlinks والمجلدات الضخمة، تأكيد قبل الكتابة. إكمال دعم اللغات عبر LSP/محرك بحث أفضل قادم لاحقاً.
- **نسخة unsigned:** الإنشاء الحالي غير موقّع Authenticode، لذلك SmartScreen قد يحذر. يلزم شراء/إعداد شهادة توقيع قبل التوزيع العام.
- **المنافسة الواقعية:** واجهة وحدها لا تجعل التطبيق منافساً؛ الأولويات هي agent loop مضبوط، review diff، worktrees، streaming/استئناف، اختبار تلقائي، دعم مكونات provider موثوق، وتزامن سحابي آمن.

## مراحل مقترحة

1. **Desktop shell (هذه المعاينة):** layout مستقل، فتح مجلد، مستكشف/محرر نصي، محادثة OpenAI-compatible، terminal تأكيدي، إعدادات محلية.
2. **Coding-agent MVP:** استعراض/بحث، patch-based edit، diff review/revert، run test، Git read-only، سجل أداة قابل للتدقيق، إلغاء فوري واختبارات للأذونات.
3. **مزودات وحسابات:** adapters مصممة وفق capabilities؛ Hugging Face OAuth في مسار جديد بعد مراجعة أمنية؛ اختبار وإطلاق OpenAI SIWC المحلي بعد مراجعة الشروط واختبار حساب فعلي، وطلب مسار الشريك إن صار المنتج مستضافاً/مدفوعاً.
4. **IDE منافس:** LSP، tabs/split، git stage/commit، debugger/test explorer، extensions محدودة ذات sandbox، worktrees وعمل متعدد الوكلاء.
5. **توزيع:** تجربة Windows signed، updater مع توقيعات، macOS/Linux لاحقاً، telemetry اختياري opt-in فقط.

## حالة التنفيذ في هذا الفرع

المعاينة البرمجية موجودة في [`desktop-app/`](desktop-app/README-AR.md). دعم filesystem والكتابة والبحث والمحادثة عبر مزود متوافق والطرفية التأكيدية يتطلب تشغيل Electron؛ ملفات Electron غير مثبتة في بيئة العمل هنا لأن تنزيل binary أخفق بسبب شهادة TLS، لذا لم تُنتج نسخة EXE محلية. فحوص Node على الشيفرة واختبارات طبقة الحماية تعمل. يهيّئ CI Windows لتغليف EXE عند دفع التغييرات.
