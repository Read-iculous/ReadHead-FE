/**
 * FE-40 spike fixtures — the 5 test articles required by the go/no-go gate
 * (ADR-20 criterion 1): Medium-style long-form EN, Wikipedia-style EN,
 * NYTimes-style EN, a LONG Vietnamese article and an RTL (Arabic) article.
 * Content is authored locally (representative style/length, no copied text);
 * everything runs offline inside the harness — no CDN, no network.
 *
 * Font note (pretext README caveat): always a NAMED font — `system-ui` is
 * unsafe and generic families can resolve differently in canvas vs DOM.
 * Arial is used throughout: on Windows it covers Latin + Vietnamese
 * (Latin Extended Additional) + Arabic scripts, so canvas and DOM pick the
 * same face.
 */

export interface SpikeArticle {
  id: string;
  label: string;
  /** `document.documentElement.lang` equivalent — passed to pretext `setLocale()`. */
  locale: string;
  direction: "ltr" | "rtl";
  font: string;
  paragraphs: string[];
}

export const SPIKE_WIDTH = 640;
export const SPIKE_FONT_SIZE = 16;
export const SPIKE_LINE_HEIGHT = 26;

export function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export function articleWordCount(article: SpikeArticle): number {
  return article.paragraphs.reduce((sum, p) => sum + wordCount(p), 0);
}

export const SPIKE_ARTICLES: SpikeArticle[] = [
  {
    id: "medium",
    label: "Medium-style long-form (EN)",
    locale: "en",
    direction: "ltr",
    font: "16px Arial",
    paragraphs: [
      "Every engineering organization eventually confronts the same uncomfortable question: what happens to velocity when the team doubles? The naive answer is that it doubles too. The experienced answer is more sobering. Communication paths grow quadratically, onboarding consumes senior time, and the shared mental model that made the original group fast dissolves into specialization.",
      "I have watched this play out at three companies now. The pattern is always the same. First, the small team ships with a speed that feels almost reckless. Decisions happen in hallways. The architecture lives in one person's head, and that person reviews everything. Then the hiring wave arrives, and suddenly the hallway is a conference call with eleven people and the architecture lives in a document nobody reads.",
      "The conventional response is process. More RFCs, more review layers, more status meetings. Process is not wrong, exactly — some coordination is genuinely necessary — but it treats the symptom while ignoring the actual disease: the codebase has stopped being a place where a newcomer can form an accurate model in a week.",
      "What actually preserves velocity is boring: readable code, honest tests, documentation written for the reader rather than the writer, and a culture where deleting things is celebrated as loudly as shipping them. None of this photographs well in a launch post, which is precisely why it keeps being forgotten.",
      "Consider the humble migration script. Teams love to write them and hate to delete them. Six months later, a new engineer finds three conflicting migration paths and spends two days discovering which one is real. The cost was never the script; it was the ambiguity around which artifacts still matter.",
      "There is a deeper point here about defaults. Every system has defaults — in its dependencies, its review policy, its deprecation posture — and those defaults compound silently. A team that never questions a default is a team that will eventually be governed by it. The most valuable habit I have observed in fast-aging organizations is a quarterly ritual of asking: which of our standing decisions has quietly stopped earning its keep?",
      "None of this requires genius. It requires the willingness to treat maintenance as a first-class product, with a roadmap, a budget and a definition of done. The teams that do this do not get slower when they grow. They get slower only when they stop paying attention, and that, unlike headcount, is a choice.",
    ],
  },
  {
    id: "wikipedia",
    label: "Wikipedia-style encyclopedic (EN)",
    locale: "en",
    direction: "ltr",
    font: "16px Arial",
    paragraphs: [
      "The printing press is a device that applies pressure to an inked surface resting upon a print medium (such as paper or cloth), thereby transferring the ink. Typically used for texts, the invention and global spread of the printing press was one of the most influential events of the second millennium.",
      "In Germany, around 1440, goldsmith Johannes Gutenberg invented the movable-type printing press. His work led to an information explosion and the unprecedented mass-spread of literature throughout Europe. Modelled on the design of existing screw presses, a single Renaissance printing press could produce up to 3,600 pages per workday, compared to forty by hand-printing and a few by the hand-copying method.",
      "Gutenberg's newly devised hand mould made movable type possible. It permitted the precise and rapid creation of lead movable types in large quantities. The movable type was assembled into lines of text, which were then inked and pressed onto paper — a process that remained essentially unchanged for over three centuries.",
      "The globally widespread dissemination of movable type was a watershed moment in human history. In Europe, the arrival of mechanical movable type printing introduced the era of mass communication, which permanently altered the structure of society. The relatively unrestricted circulation of information — including revolutionary ideas — transcended borders and captured the masses in the Reformation.",
      "The operation of a press became synonymous with the enterprise of printing, and lent its name to a new branch of media: the \"press\" (see Fourth Estate). Hospitals, universities, and civic authorities alike adopted the technology; by 1500, printing presses in operation throughout Western Europe had produced more than twenty million volumes.",
      "In the 19th century, the replacement of the flat-bed press with the rotary press allowed printing to continue uninterrupted: paper fed through the press in a continuous roll, and both cylinders rotated at speed. By the 1930s, a modern rotary press could print 100,000 copies of a 48-page newspaper in a single hour.",
      "The typographical complexity of non-Latin scripts posed lasting challenges. Arabic script, with its cursive joining rules, resisted mechanical typesetting until the 19th century; Chinese printing with tens of thousands of distinct characters relied on woodblock methods far longer than European printers ever did.",
      "Scholars debate the extent to which the printing press caused the Reformation, the Scientific Revolution, and the standardization of vernacular languages. What is not debated is the direction of the effect: cheaper reproduction of text lowered the marginal cost of spreading an idea to nearly zero, and institutions built on scarcity of information never recovered.",
    ],
  },
  {
    id: "nytimes",
    label: "NYTimes-style news feature (EN)",
    locale: "en",
    direction: "ltr",
    font: "16px Arial",
    paragraphs: [
      "PORTLAND, Ore. — The warehouse on the east side of the river has changed hands four times since the recession, and each new owner promised the neighborhood the same thing: jobs. What the neighborhood got, in roughly equal measure, was traffic, noise and a slow-motion argument about what a city owes the people who live in it.",
      "City officials approved the rezoning in a 4-to-1 vote late Tuesday, capping a two-year battle that pitted the regional logistics industry against a coalition of neighborhood associations, environmental groups and two of the state's largest public-employee unions.",
      "\"We are not anti-jobs,\" said Maria Delgado, who has lived two blocks from the facility since 1998 and organized the first petition drive. \"We are anti-800-diesel-trucks-a-day on a street where children wait for a school bus.\"",
      "The company, which operates 47 similar facilities across the country, said in a statement that the Portland site would create approximately 620 positions, 70 percent of them full-time with benefits, and that it had agreed to a binding schedule of electric-truck conversions by 2031.",
      "Economists who study the long-run effects of distribution centers are skeptical of both claims. The jobs are real, they say, but so is the displacement: warehouse wages rarely offset the housing pressure that follows large employers into historically affordable districts.",
      "The council's compromise includes a community benefits agreement — the first of its kind in the state — with quarterly audits, a local-hiring target of 40 percent and an independent monitor funded by a fee on every truck that crosses the neighborhood's northern boundary.",
      "\"Everybody declared victory, which usually means nobody got what they wanted,\" said State Representative Alan Whitfield, who watched the vote from the back of the chamber. \"But this is what governing looks like when nobody has the votes to just ignore the other side.\"",
      "Construction is expected to begin in the spring, pending a final environmental review that the company's lawyers have already signaled they will contest if it extends past June.",
      "For the residents who spent two years attending hearings, the vote was less about trucks than about precedence. If a community benefits agreement can hold here, in a state legislature that has historically favored industry, organizers in three neighboring counties say they intend to copy the template word for word.",
    ],
  },
  {
    id: "vietnamese",
    label: "Bài báo tiếng Việt dài (VI)",
    locale: "vi",
    direction: "ltr",
    font: "16px Arial",
    paragraphs: [
      "Trong những năm gần đây, việc chuyển đổi số trong giáo dục Việt Nam đã trở thành một trong những ưu tiên hàng đầu của cả hệ thống, từ bậc phổ thông đến đại học, với nhiều chương trình lớn được triển khai đồng bộ trên toàn quốc và nguồn lực đầu tư ngày càng tăng.",
      "Theo báo cáo của Bộ Giáo dục và Đào tạo, đến hết năm học vừa qua, có hơn 70 phần trăm trường phổ thông đã xây dựng được hệ thống quản trị số, trong đó gần một nửa áp dụng sổ điểm điện tử và hồ sơ học tập trực tuyến cho toàn bộ học sinh của trường mình.",
      "Tuy nhiên, đằng sau những con số tăng trưởng ấn tượng đó là hàng loạt câu hỏi thực tế chưa có lời giải trọn vẹn: giáo viên ở vùng sâu vùng xa có đủ thiết bị và kỹ năng để sử dụng các nền tảng này hay không, chi phí duy trì hạ tầng sau khi dự án kết thúc sẽ do ai chịu trách nhiệm, và quan trọng hơn cả, việc số hóa có thực sự cải thiện kết quả học tập của học sinh hay chỉ thay đổi hình thức quản lý.",
      "Một khảo sát độc lập trên 2.400 giáo viên trung học ở 18 tỉnh thành cho thấy khoảng 62 phần trăm được hỏi cho rằng khối lượng hành chính của họ tăng lên sau khi chuyển sang quy trình số, trong khi chỉ 28 phần trăm nhận thấy học sinh tham gia lớp học tích cực hơn một cách rõ rệt.",
      "\"Chúng tôi không chống lại công nghệ, chúng tôi chỉ muốn công nghệ làm việc thay con người ở những việc nhàm chán, thay vì thêm một lớp báo cáo nữa\", một giáo viên văn học ở Nghệ An chia sẻ trong buổi tọa đàm cuối tuần trước, thu hút hàng nghìn lượt bình luận đồng tình.",
      "Đại diện một đơn vị cung cấp giải pháp học tập lớn trong nước thừa nhận rằng giai đoạn đầu triển khai luôn là khó khăn nhất, bởi trường học cần thời gian để điều chỉnh thói quen, còn nhà cung cấp cần lắng nghe phản hồi thực tế thay vì áp đặt lộ trình từ trên xuống.",
      "Nhiều chuyên gia cho rằng bài học quan trọng nhất từ các chương trình chuyển đổi số trước đây là: công nghệ chỉ phát huy hiệu quả khi đi cùng sự thay đổi về cách tổ chức dạy học và đánh giá, nếu không thì mọi khoản đầu tư đều có nguy cơ trở thành \"chi phí để có màn hình đẹp hơn\".",
      "Dự kiến trong quý tới, Bộ sẽ ban hành bộ tiêu chí đánh giá mức độ chuyển đổi số của từng trường, chuyển trọng tâm từ việc có hay không có phần mềm sang việc dữ liệu có được sử dụng để cải thiện chất lượng dạy học hay không — một thay đổi được cộng đồng giáo viên mong chờ từ lâu.",
    ],
  },
  {
    id: "arabic",
    label: "مقالة عربية RTL (AR)",
    locale: "ar",
    direction: "rtl",
    font: "16px Arial",
    paragraphs: [
      "تعتبر القراءة من أهم الوسائل التي يكتسب بها الإنسان المعرفة عبر العصور، فقد كانت أول كلمة نزلت في القرآن الكريم هي \"اقرأ\"، مما يدل على المكانة العالية التي تحتلها القراءة في بناء الفكر والحضارة الإنسانية على مر التاريخ.",
      "وفي العصر الحديث، تغيّرت عادات القراءة تغيّراً جذرياً مع انتشار الهواتف الذكية ووسائل التواصل الاجتماعي، حيث أصبح القارئ العربي يقضي وقتاً أطول في تصفح المقاطع القصيرة على حساب الكتب والمقالات الطويلة التي تتطلب تركيزاً أعمق.",
      "وتشير الدراسات الإقليمية إلى أن متوسط ساعات القراءة السنوية للفرد العربي لا يتجاوز ست عشرة ساعة، وهو رقم متدنٍ مقارنة بالمتوسطات العالمية، رغم أن الفجوة تتفاوت بوضوح بين الدول التي تتمتع ببنية مكتبية متطورة وتلك التي تعاني من نقص المكتبات العامة.",
      "ومن جهة أخرى، برزت في السنوات الأخيرة مبادرات شبابية عديدة لتشجيع القراءة، منها نوادي الكتاب الرقمية التي تجتمع عبر الإنترنت، وتطبيقات الملخصات الصوتية باللغة العربية، ومسابقات القراءة الوطنية التي تنظمها وزارات الثقافة في عدة دول.",
      "ويؤكد الباحثون أن جودة القراءة لا تقل أهمية عن كمّها، فالقراءة العميقة للتأمل والتحليل تصنع قدرة التفكير النقدي، بينما قد تزيد القراءة السطحية المتسارعة من المعلومات دون أن تبني منظومة معرفية مترابطة في ذهن القارئ.",
      "ويبقى التحدي الأكبر هو توفير محتوى عربي رقمي عالي الجودة، فالترجمات المتاحة ما زالت محدودة، والمؤلفات الأصلية في العلوم والتكنولوجيا باللغة العربية لا تلبي الحاجة المتزايدة لملايين الطلاب والباحثين في المنطقة.",
      "وتشمل الحلول المقترحة دعم الناشرين العرب مادياً ومعنوياً، وتشجيع تأليف الكتب الجديدة بدلاً من الاقتصار على الترجمة، وبناء قواعد بيانات موحدة للمصطلحات العلمية حتى لا يشتت القارئ بين ترجمات متعددة للمفهوم الواحد، إضافة إلى تدريب محررين متخصصين في تحرير المحتوى المعرفي بلغة عربية سليمة وواضحة.",
      "وأخيراً، لا بد من تذكير أن بناء جيل قارئ جديد مسؤولية مشتركة بين الأسرة والمدرسة ووسائل الإعلام، فالطفل الذي يرى والديه يقرؤون يومياً يتعلم أن القراءة عادة حياة وليست واجباً مدرسياً عابراً، ولهذا السبب تحديداً تبقى حملة التوعية المجتمعية ركيزة أساسية في أي استراتيجية وطنية للقراءة.",
    ],
  },
];
