/**
 * Interface text in English and Arabic. English strings are the keys, so code reads naturally and
 * a missing translation falls back to English. Arabic is used when Obsidian's language is Arabic.
 */
const AR: Record<string, string> = {
	// bar and output
	Copy: "نسخ",
	Run: "تشغيل",
	Stop: "إيقاف",
	"Copy code": "نسخ الشيفرة",
	"Run code": "تشغيل الشيفرة",
	"Copy output": "نسخ المخرجات",
	"Clear output": "مسح المخرجات",
	"Input for the program": "مدخلات البرنامج",
	"Type input for the program, then press Enter": "اكتب مدخلات البرنامج ثم اضغط Enter",
	"Running {name}… {time}": "يعمل {name}… {time}",
	"{name} preview": "معاينة {name}",
	"{name} page is live": "صفحة {name} تعمل الآن",
	"Finished · {time}": "انتهى · {time}",
	"Stopped · {time}": "أوقِف · {time}",
	"Couldn't run": "تعذّر التشغيل",
	"Exit code {code} · {time}": "رمز الخروج {code} · {time}",
	"HTML preview": "معاينة HTML",
	"… {n} earlier characters dropped (output limit in settings)": "… حُذف {n} حرفًا أقدم (حدّ المخرجات في الإعدادات)",
	"Stopped after {n} s (time limit in settings).": "أوقِف بعد {n} ث (الحدّ الزمني في الإعدادات).",
	"Click to copy": "انقر للنسخ",
	Copied: "نُسخ",
	"Code copied": "نُسخت الشيفرة",
	"Couldn't copy to the clipboard.": "تعذّر النسخ إلى الحافظة.",
	"Running programs needs Obsidian for desktop.": "تشغيل البرامج يحتاج Obsidian لسطح المكتب.",
	"Run file (Ctrl/Cmd + Enter)": "تشغيل الملف (Ctrl/Cmd + Enter)",
	"Copy file contents": "نسخ محتوى الملف",
	// running
	'Brief Coder can\'t run "{lang}" code blocks.': "لا يستطيع Brief Coder تشغيل كتل «{lang}».",
	"{lang} runs on Obsidian for desktop.": "تعمل {lang} في Obsidian لسطح المكتب.",
	"{lang} runs on Obsidian for desktop. On mobile, Brief Coder runs JavaScript and HTML.":
		"تعمل {lang} في Obsidian لسطح المكتب. على الجوال يشغّل Brief Coder لغتي JavaScript وHTML.",
	"Brief Coder can't run {lang} yet.": "لا يستطيع Brief Coder تشغيل {lang} بعد.",
	"{lang} isn't installed, or Obsidian can't find it (tried: {tried}).": "{lang} غير مثبّتة، أو لم يجدها Obsidian (جُرّب: {tried}).",
	"Install it, or set its command in Settings → Brief Coder → Languages.": "ثبّتها، أو حدّد أمرها في الإعدادات ← Brief Coder ← اللغات.",
	"Run this {lang} code?": "تشغيل شيفرة {lang} هذه؟",
	"From {path}. It runs on your computer with your permissions. Only run code you trust.":
		"من {path}. تعمل على حاسوبك بصلاحياتك. لا تشغّل إلا شيفرة تثق بها.",
	"It runs on your computer with your permissions. Only run code you trust.": "تعمل على حاسوبك بصلاحياتك. لا تشغّل إلا شيفرة تثق بها.",
	"Run {n} code blocks in this note?": "تشغيل {n} كتل شيفرة في هذه الملاحظة؟",
	"They run one after another: {list}. Stop all running code ends the sequence.":
		"تعمل واحدة بعد الأخرى: {list}. أمر «إيقاف كل الشيفرات» ينهي التسلسل.",
	Cancel: "إلغاء",
	"Run all": "تشغيل الكل",
	// sites: web root, PHP pages, page frame, HTML files
	Source: "المصدر",
	Page: "الصفحة",
	Preview: "معاينة",
	Request: "الطلب",
	Method: "الطريقة",
	"Query string": "سلسلة الاستعلام",
	"POST fields": "حقول POST",
	Cookies: "ملفات تعريف الارتباط",
	Send: "إرسال",
	"Reset session": "إعادة ضبط الجلسة",
	"Stop server": "إيقاف الخادم",
	"PHP page": "صفحة PHP",
	"HTTP {status}: {url}": "HTTP {status}: {url}",
	"The server is stopped. Run the block again to start it.": "الخادم متوقف. شغّل الكتلة مرة أخرى لبدئه.",
	'"{file}" isn\'t a path inside the note\'s web root: no "..", and no absolute paths.': "«{file}» ليس مسارًا داخل جذر الويب للملاحظة: بلا «..» وبلا مسارات مطلقة.",
	'Not files of the web root (no "..", no absolute paths): {files}': "ليست ملفات في جذر الويب (بلا «..» وبلا مسارات مطلقة): {files}",
	"{message} (type your answer, then press Enter)": "{message} (اكتب إجابتك ثم اضغط Enter)",
	"{message} (type y or n, then press Enter)": "{message} (اكتب y أو n ثم اضغط Enter)",
	"HTML files open in": "تُفتح ملفات HTML في",
	"Preview shows the page rendered, with a Source button to edit it. Scripts in a page outside your trusted folders wait until you allow them.":
		"تعرض المعاينة الصفحة جاهزة مع زر المصدر للتعديل. النصوص البرمجية في صفحة خارج مجلداتك الموثوقة تنتظر إذنك.",
	"Show the page": "عرض الصفحة",
	"Edit the source": "تعديل المصدر",
	"Scripts are off for this page: it's outside your trusted folders.": "النصوص البرمجية معطّلة في هذه الصفحة: فهي خارج مجلداتك الموثوقة.",
	"Allow scripts": "السماح بالنصوص البرمجية",
	"PHP isn't installed, or Obsidian can't find it.": "PHP غير مثبّت، أو لا يجده Obsidian.",
	"Shown without the note's PHP server: {reason}": "تُعرض الصفحة دون خادم PHP الخاص بالملاحظة: {reason}",
	"PHP stopped as soon as it started.": "توقف PHP فور بدئه.",
	"PHP didn't start in {n} s.": "لم يبدأ PHP خلال {n} ث.",
	"Another program answered on port {port}.": "أجاب برنامج آخر على المنفذ {port}.",
	"Too many redirects ({n}).": "عمليات إعادة توجيه كثيرة جدًا ({n}).",
	"Stopped.": "أُوقف.",
	"The page is larger than {n} KB (the output limit in settings).": "الصفحة أكبر من {n} كيلوبايت (حد المخرجات في الإعدادات).",
	"The PHP server didn't answer in {n} s.": "لم يُجب خادم PHP خلال {n} ث.",
	"The note's other file= blocks are written to its web root and can run too: {files}": "تُكتب كتل file= الأخرى في الملاحظة إلى جذر الويب الخاص بها ويمكن أن تعمل أيضًا: {files}",
	"Left out of the page (larger than {n} MB): {files}": "استُبعدت من الصفحة (أكبر من {n} ميغابايت): {files}",
	// sites: PDO without MySQL, Node servers
	"No MySQL server answered, so this ran with SQLite, seeded from the note's SQL.": "لم يُجب خادم MySQL، فعمل هذا مع SQLite المعبّأة من شيفرة SQL في الملاحظة.",
	"SQL seed": "تعبئة SQL",
	"✓ pdo_sqlite: PDO falls back to SQLite when no MySQL server answers": "✓ pdo_sqlite: يتحوّل PDO إلى SQLite حين لا يُجيب خادم MySQL",
	"pdo_sqlite is off, so PDO can't fall back to SQLite. Turn it on in php.ini: extension=pdo_sqlite":
		"pdo_sqlite معطّل، فلا يستطيع PDO التحوّل إلى SQLite. فعّله في php.ini: extension=pdo_sqlite",
	"Node page": "صفحة Node",
	"Port {asked} is in use, so the server listens on {port} instead.": "المنفذ {asked} مشغول، فيستمع الخادم على {port} بدلًا منه.",
	"Listening on 127.0.0.1:{port}.": "يستمع على 127.0.0.1:{port}.",
	"A server block needs Node.js, and Obsidian can't find it.": "كتلة الخادم تحتاج Node.js، ولا يجده Obsidian.",
	"Install {n} npm packages?": "تثبيت {n} من حزم npm؟",
	"Install the npm package {name}?": "تثبيت حزمة npm ‏{name}؟",
	"The block uses packages that aren't installed: {names}. Brief Coder can install them with npm into its cache folder ({folder}) and reuse them in later runs. Packages run on your computer with your permissions.":
		"تستخدم الكتلة حزمًا غير مثبّتة: {names}. يستطيع Brief Coder تثبيتها بـ npm في مجلد التخزين المؤقت الخاص به ({folder}) وإعادة استخدامها في المرات التالية. تعمل الحزم على حاسوبك بصلاحياتك.",
	Install: "تثبيت",
	"Not run: the block needs packages that aren't installed: {names}.": "لم تعمل: تحتاج الكتلة حزمًا غير مثبّتة: {names}.",
	"Installing {names} didn't work (see the output above).": "لم ينجح تثبيت {names} (انظر المخرجات أعلاه).",
	"Installing {names} into {folder}…": "يُثبَّت {names} في {folder}…",
	"npm isn't installed, or Obsidian can't find it. It comes with Node.js.": "npm غير مثبّت، أو لا يجده Obsidian. يأتي مع Node.js.",
	// notebooks
	Notebook: "دفتر",
	"This notebook can't be shown.": "تعذّر عرض هذا الدفتر.",
	"The file hasn't been changed.": "لم يتغيّر الملف.",
	"This file is too large to open as a notebook.": "هذا الملف أكبر من أن يُفتح دفترًا.",
	"It isn't valid JSON: {reason}": "ليس JSON صالحًا: {reason}",
	"It uses notebook format {version}. Brief Coder reads format 4.": "يستخدم صيغة الدفاتر {version}. يقرأ Brief Coder الصيغة 4.",
	"It's JSON, but not a Jupyter notebook.": "هذا JSON لكنه ليس دفتر Jupyter.",
	"This notebook has no cells.": "لا خلايا في هذا الدفتر.",
	"You trust this notebook. Its HTML and scripts show in a sandbox, cut off from your vault and from Obsidian.":
		"أنت تثق بهذا الدفتر. يظهر ما فيه من HTML ونصوص برمجية في بيئة معزولة عن خزنتك وعن Obsidian.",
	"Revoke trust": "سحب الثقة",
	"This notebook changed after you trusted it, so its HTML and scripts are blocked again.":
		"تغيّر هذا الدفتر بعد أن وثقت به، فحُظر ما فيه من HTML ونصوص برمجية من جديد.",
	"Outputs blocked for having HTML or scripts: {n}. Text and images show.": "المخرجات المحظورة لاحتوائها على HTML أو نصوص برمجية: {n}. يظهر النص والصور.",
	"Trusting shows them in a sandbox, cut off from your vault and from Obsidian. They can still reach the internet. Your code doesn't run.":
		"الثقة تعرضها في بيئة معزولة عن خزنتك وعن Obsidian، لكنها تستطيع الوصول إلى الإنترنت. لا تعمل شيفرتك.",
	"Trust this notebook": "الوثوق بهذا الدفتر",
	"This cell's type isn't supported.": "نوع هذه الخلية غير مدعوم.",
	"… {n} more characters not shown.": "… {n} حرفًا إضافيًا لم يظهر.",
	"Output image": "صورة المخرجات",
	"HTML or a script is blocked in this output.": "حُظر HTML أو نص برمجي في هذه المخرجات.",
	"This output can't be shown ({type}).": "تعذّر عرض هذه المخرجات ({type}).",
	"This output's type isn't supported.": "نوع هذه المخرجات غير مدعوم.",
	"Notebook output": "مخرجات الدفتر",
	"This markdown is too large to format, so it shows as plain text.": "هذا النص أكبر من أن يُنسَّق، فيظهر نصًا عاديًا.",
	// commands
	"Run code block at cursor": "تشغيل كتلة الشيفرة عند المؤشر",
	"Copy code block at cursor": "نسخ كتلة الشيفرة عند المؤشر",
	"Run all code blocks in this note": "تشغيل كل كتل الشيفرة في هذه الملاحظة",
	"Clear all outputs in this note": "مسح كل المخرجات في هذه الملاحظة",
	"Stop all running code": "إيقاف كل الشيفرات العاملة",
	"Create new code file": "إنشاء ملف شيفرة جديد",
	"Run current code file": "تشغيل ملف الشيفرة الحالي",
	"Review agent changes": "مراجعة تغييرات الوكلاء",
	// new file
	"New code file": "ملف شيفرة جديد",
	"File name": "اسم الملف",
	"Created next to the current note. Include a folder to put it elsewhere, e.g. scripts/tool.py.":
		"يُنشأ بجانب الملاحظة الحالية. أضف مجلدًا لوضعه في مكان آخر، مثل scripts/tool.py.",
	Create: "إنشاء",
	"Add an extension, e.g. script.py or app.js": "أضف امتدادًا، مثل script.py أو app.js",
	".{ext} files aren't opened by Brief Coder. Add it in Settings → Brief Coder → Code files.":
		"ملفات ‎.{ext} لا يفتحها Brief Coder. أضفها في الإعدادات ← Brief Coder ← ملفات الشيفرة.",
	"{path} already exists.": "{path} موجود مسبقًا.",
	"Couldn't create {path}: {error}": "تعذّر إنشاء {path}: {error}",
	// settings
	"Code blocks": "كتل الشيفرة",
	"Show Run and Copy bar": "إظهار شريط التشغيل والنسخ",
	"A bar under each code block with the language, Copy, Run and the program's output.":
		"شريط أسفل كل كتلة شيفرة فيه اللغة والنسخ والتشغيل ومخرجات البرنامج.",
	"Hide Obsidian's copy button": "إخفاء زر النسخ في Obsidian",
	"Avoids two copy buttons on the same code block.": "يمنع ظهور زرّي نسخ على الكتلة نفسها.",
	"Click inline code to copy": "النقر على الشيفرة المضمّنة ينسخها",
	"In reading view, click any inline code to copy it.": "في وضع القراءة، انقر أي شيفرة مضمّنة لنسخها.",
	"Running code": "تشغيل الشيفرة",
	"Ask before running": "السؤال قبل التشغيل",
	"Confirm every run, wherever the note is.": "تأكيد كل تشغيل، أينما كانت الملاحظة.",
	"Trusted folders": "المجلدات الموثوقة",
	"Code in notes inside these folders runs on click; anywhere else, Brief Coder shows the code and asks first. One folder per line; / means the whole vault.":
		"تعمل الشيفرة في ملاحظات هذه المجلدات بنقرة؛ وفي غيرها يعرض Brief Coder الشيفرة ويسأل أولًا. مجلد في كل سطر؛ و/ تعني الخزنة كلها.",
	"Time limit (seconds)": "الحدّ الزمني (ثوانٍ)",
	"Stop programs that run longer than this. 0 = no limit (use Stop).": "يوقف البرامج التي تتجاوز هذه المدة. 0 = بلا حدّ (استخدم إيقاف).",
	"Output kept per run (KB)": "المخرجات المحفوظة لكل تشغيل (ك.ب)",
	"Older output is dropped beyond this, so endless printing can't slow Obsidian down.":
		"تُحذف المخرجات الأقدم بعد هذا الحدّ، فلا تُبطئ الطباعةُ المتواصلة Obsidian.",
	"Working folder for code blocks": "مجلد العمل لكتل الشيفرة",
	"Where relative paths in your code point to.": "المكان الذي تشير إليه المسارات النسبية في شيفرتك.",
	"The note's folder": "مجلد الملاحظة",
	"A temporary folder": "مجلد مؤقت",
	"JavaScript runs with": "تعمل JavaScript بواسطة",
	"Auto uses Node.js when it's installed, otherwise the in-app sandbox, which runs like JavaScript in a browser tab, with no access to your files or to Obsidian. Mobile always uses the sandbox.":
		"التلقائي يستخدم Node.js إن كان مثبّتًا، وإلا فالبيئة المعزولة داخل التطبيق، وهي تعمل مثل JavaScript في تبويب متصفح بلا وصول إلى ملفاتك أو إلى Obsidian. الجوال يستخدم البيئة المعزولة دائمًا.",
	Auto: "تلقائي",
	"In-app sandbox": "بيئة معزولة داخل التطبيق",
	"Code files": "ملفات الشيفرة",
	"Open these file types in Brief Coder": "فتح أنواع الملفات هذه في Brief Coder",
	"Comma-separated extensions. Reload Obsidian after changing this list.": "امتدادات مفصولة بفواصل. أعد تحميل Obsidian بعد تغيير القائمة.",
	"Line numbers": "أرقام الأسطر",
	"Wrap text files": "التفاف الملفات النصية",
	"{file} is over 5 MB: read-only.": "{file} أكبر من 5 ميجابايت: للقراءة فقط.",
	"Wrap long lines": "التفاف الأسطر الطويلة",
	"Tab size": "حجم المسافة البادئة",
	Languages: "اللغات",
	"On mobile, Brief Coder runs JavaScript and HTML inside Obsidian. Other languages run in Obsidian for desktop.":
		"على الجوال يشغّل Brief Coder لغتي JavaScript وHTML داخل Obsidian. وتعمل اللغات الأخرى في Obsidian لسطح المكتب.",
	"Brief Coder uses the languages installed on this computer. Leave a command empty for the default, or enter a full path or extra options (for example /opt/homebrew/bin/python3.12).":
		"يستخدم Brief Coder اللغات المثبّتة على هذا الحاسوب. اترك الأمر فارغًا للافتراضي، أو أدخل مسارًا كاملًا أو خيارات إضافية (مثل ‎/opt/homebrew/bin/python3.12).",
	"Check installed languages": "فحص اللغات المثبّتة",
	"Shows which languages can run here and which program runs each one.": "يعرض اللغات التي تعمل هنا والبرنامج الذي يشغّل كلًّا منها.",
	Check: "فحص",
	"Checking…": "جارٍ الفحص…",
	"Check again": "إعادة الفحص",
	"Code blocks: {list}": "كتل الشيفرة: {list}",
	"{list} only": "{list} فقط",
	"Node.js not found — JavaScript runs in the in-app sandbox": "لم يُعثر على Node.js — تعمل JavaScript في البيئة المعزولة",
	"Not found — install it, or enter its path": "غير موجودة — ثبّتها أو أدخل مسارها",
	// agent bridge
	"Agent bridge": "جسر الوكلاء",
	"Let agents read this vault": "السماح للوكلاء بقراءة هذه الخزنة",
	"Off by default. When on, local agents such as Claude Code and Raqeeb can search and read notes in the folders below through coder-bridge.mjs, over stdio on this computer. Nothing is sent anywhere.":
		"معطّل افتراضيًا. عند تفعيله، يستطيع الوكلاء المحليون مثل Claude Code ورقيب البحث في ملاحظات المجلدات أدناه وقراءتها عبر coder-bridge.mjs على هذا الحاسوب فقط. لا يُرسل شيء إلى أي مكان.",
	"Folders agents can read": "المجلدات التي يقرؤها الوكلاء",
	"One per line; / means the whole vault. Hidden folders, such as Obsidian's configuration folder, are never shared.":
		"مجلد في كل سطر؛ و/ تعني الخزنة كلها. المجلدات المخفية، مثل مجلد إعدادات Obsidian، لا تُشارك أبدًا.",
	"Folders to keep private": "مجلدات تبقى خاصة",
	"Never shared, even inside a folder above.": "لا تُشارك أبدًا، حتى لو كانت داخل مجلد أعلاه.",
	"Let agents propose changes": "السماح للوكلاء باقتراح تغييرات",
	"Proposed changes are held: nothing is written until you accept them in Agent changes.":
		"التغييرات المقترحة معلّقة: لا يُكتب شيء حتى تقبلها في «تغييرات الوكلاء».",
	"Connect an agent": "ربط وكيل",
	"Download coder-bridge.mjs from the release, then add this to the agent's MCP settings (Claude Code: .mcp.json).":
		"نزّل coder-bridge.mjs من الإصدار، ثم أضف هذا إلى إعدادات MCP لدى الوكيل (Claude Code: ‎.mcp.json).",
	"Copy config": "نسخ الإعدادات",
	// agent changes
	"Agent changes": "تغييرات الوكلاء",
	"No agent changes yet.": "لا توجد تغييرات من الوكلاء بعد.",
	Refresh: "تحديث",
	Accept: "قبول",
	Reject: "رفض",
	Revert: "تراجع",
	"Show changes": "عرض التغييرات",
	"Hide changes": "إخفاء التغييرات",
	Held: "معلّق",
	Accepted: "مقبول",
	"Partly accepted": "مقبول جزئيًا",
	Rejected: "مرفوض",
	Reverted: "متراجَع عنه",
	"Partly reverted": "متراجَع عنه جزئيًا",
	Added: "إضافة",
	Changed: "تعديل",
	Deleted: "حذف",
	Applied: "طُبّق",
	"Skipped: the file changed after the proposal": "تُرك: تغيّر الملف بعد الاقتراح",
	"Skipped: you edited it after accepting": "تُرك: عدّلته بعد القبول",
	"Not allowed: outside the folders agents may change": "غير مسموح: خارج المجلدات التي يغيّرها الوكلاء",
	Failed: "فشل",
	"{agent} proposed {n} changes. Review them in Agent changes.": "اقترح {agent} {n} تغييرات. راجعها في «تغييرات الوكلاء».",
	"Accepted {ok} of {n}. {skipped} skipped: the file changed after the proposal.":
		"قُبل {ok} من {n}. تُرك {skipped} لأن الملف تغيّر بعد الاقتراح.",
	"Reverted {ok} of {n}. {skipped} skipped: you changed them after accepting.":
		"تُراجع عن {ok} من {n}. تُرك {skipped} لأنك عدّلتها بعد القبول.",
	"Settings from Coder Studio were imported. You can remove the old coder-studio plugin.":
		"استُوردت إعدادات Coder Studio. يمكنك إزالة الإضافة القديمة coder-studio.",
	// predict
	Predict: "توقّع",
	"Predict the output": "توقّع المخرجات",
	"Predict all in this note": "توقّع كل المخرجات في هذه الملاحظة",
	"Predict {n} of {total}": "توقّع {n} من {total}",
	"Predict {n} code blocks in this note?": "توقّع مخرجات {n} كتل شيفرة في هذه الملاحظة؟",
	"Guess each block's output before it runs. The outputs stay hidden until you answer, and nothing is written to the note.":
		"خمّن مخرجات كل كتلة قبل تشغيلها. تبقى المخرجات مخفية حتى تجيب، ولا يُكتب شيء في الملاحظة.",
	Start: "ابدأ",
	"What will it print?": "ماذا ستطبع؟",
	"Type the output you expect, line by line": "اكتب المخرجات التي تتوقعها سطرًا سطرًا",
	"Ignore whitespace differences": "تجاهل فروق المسافات",
	"Compare the raw HTML source": "قارن مصدر HTML الخام",
	"Run and compare": "شغّل وقارن",
	Skip: "تخطَّ",
	Next: "التالي",
	"See score": "اعرض النتيجة",
	Close: "إغلاق",
	"Running…": "جارٍ التشغيل…",
	"Couldn't run this block.": "تعذّر تشغيل هذه الكتلة.",
	"It matches.": "مطابق.",
	"It doesn't match.": "غير مطابق.",
	"(no output)": "(لا مخرجات)",
	"expected, not printed": "متوقَّع ولم يُطبع",
	"printed, not expected": "طُبع ولم يكن متوقَّعًا",
	"You left the box empty.": "تركت الخانة فارغة.",
	"Your score": "نتيجتك",
	"{correct} of {answered} right ({percent}%)": "{correct} من {answered} صحيحة ({percent}%)",
	"Nothing was answered.": "لم تُجب عن شيء.",
	"{n} skipped": "تُخطّيت {n}",
	"Nothing was written to the note.": "لم يُكتب شيء في الملاحظة.",
	"Last score for this note: {correct} of {answered} right ({percent}%)":
		"آخر نتيجة لهذه الملاحظة: {correct} من {answered} صحيحة ({percent}%)",
	"Last time you skipped every block.": "في المرة السابقة تخطّيت كل الكتل.",
	// trace
	Trace: "تتبّع",
	"Count how many times each line runs": "عُدّ مرات تنفيذ كل سطر",
	'n= takes up to 8 whole numbers, such as n="1,10,100".': 'يقبل n= حتى 8 أعداد صحيحة، مثل n="1,10,100".',
	'call= takes one plain call, such as call="sum_to(n)": a name, then names, numbers or strings in parentheses.':
		'يقبل call= استدعاءً واحدًا بسيطًا، مثل call="sum_to(n)": اسم، ثم أسماء أو أرقام أو نصوص بين قوسين.',
	"In C, call= and n= are for blocks without their own main.": "في C، الخياران call= و n= للكتل التي ليس فيها main خاصة بها.",
	"Trace for C needs gcov (it comes with gcc) or llvm-cov (with clang).": "التتبّع في C يحتاج gcov (يأتي مع gcc) أو llvm-cov (مع clang).",
	"Each line's run count is in the block's gutter.": "عدد مرات تنفيذ كل سطر في هامش الكتلة.",
	"No line counts came back: the program ended before they were saved.": "لم تصل أعداد الأسطر: انتهى البرنامج قبل حفظها.",
};

let arabic = false;

/** Set once at load from Obsidian's getLanguage() (main.ts), so this module needs no Obsidian import and stays testable. */
export function setLanguage(code: string): void {
	arabic = code.toLowerCase().startsWith("ar");
}

export function isArabic(): boolean {
	return arabic;
}

/** Translates `en` and fills `{name}` placeholders. */
export function t(en: string, vars?: Record<string, string | number>): string {
	const s = (isArabic() && AR[en]) || en;
	return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

/** Keys with no Arabic text (tests use this to keep the table complete). */
export function hasArabic(en: string): boolean {
	return en in AR;
}
