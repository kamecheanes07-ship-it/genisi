# Genisi Ai للأندرويد

هذا تطبيق Android أصلي خفيف يعرض واجهة Genisi المستضافة داخل WebView آمن، مع أيقونة المستخدم نفسها والاسم **Genisi Ai**.

- الحد الأدنى للتثبيت: Android 5.0 / API 21.
- الاستهداف: Android 15 / API 35.
- يحتاج اتصالاً بالإنترنت؛ المحادثة والحسابات والنموذج ما زالت تعمل على الخادم، ولا يعمل التطبيق دون اتصال.
- عنوان الخدمة الافتراضي: `https://anesnt2026-genisi-2.hf.space/`.
- لتغيير المضيف عند البناء: `gradle -p android-app -PGENISI_BASE_URL=https://your-host.example/ :app:assembleDebug`.
- يدعم اختيار مرفقات متعددة، روابط HTTPS الخارجية، الرجوع داخل سجل التصفح، وصلاحيات الميكروفون/الكاميرا عند طلبها من الصفحة.

## تنزيل APK

كل دفع لتغييرات `android-app/` على فرع `arena/342b40df-genisi` يشغّل GitHub Actions. نزّل الملف `app-debug.apk` من Artifact باسم **Genisi-Ai-Android-5-plus**.

للتثبيت اليدوي، انقل APK إلى الهاتف، اسمح بالتثبيت من هذا المصدر إذا طلب Android ذلك، ثم افتحه. APK المبني في GitHub Actions موقّع بمفتاح debug؛ مناسب للتثبيت والتجربة، وليس للنشر على Google Play أو لتحديثات مستمرة بتوقيع ثابت.

> التثبيت على Android 5 مدعوم من ناحية `minSdkVersion=21`، لكن يلزم وجود Android System WebView/Chrome محدّث لأن واجهة Genisi الحديثة تعتمد على ميزات JavaScript حديثة. لم يُختبر التطبيق على هاتف Android فعلي في بيئة البناء.
