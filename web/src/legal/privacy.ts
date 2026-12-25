import type { LegalDoc, LegalLang } from './types';

export const PRIVACY: Record<LegalLang, LegalDoc> = {
  ja: {
    title: 'プライバシーポリシー',
    intro: ['株式会社Ｍｅｔａｗａｒｅ（以下「当社」）は、AI による動画制作サービス「{name}」（以下「本サービス」）における個人情報その他のユーザーの情報の取扱いについて、以下のとおり定めます。'],
    sections: [
      { h: '1. 事業者', p: [
        '株式会社Ｍｅｔａｗａｒｅ　〒150-0001 東京都渋谷区神宮前六丁目23番4号 桑野ビル2階　代表取締役 神仲俊明',
      ] },
      { h: '2. 取得する情報', p: [
        '（1）アカウントの情報：メールアドレス、表示名。Google または LINE でログインする場合は、その外部サービスから表示名、プロフィール画像、アカウントの識別子を受け取ります（LINE の場合、メールアドレスは受け取りません）。パスワードは当社のアカウント基盤で管理し、本サービスのサーバーは受け取りません。',
        '（2）プロフィール：ユーザーが任意で入力する表示名、アイコン画像、自己紹介、国・都市、職種、利用目的、経験の程度。',
        '（3）利用の記録：登録日時、ログインの日時と方法、IP アドレス、ブラウザの種類、言語の設定。',
        '（4）制作の内容：ユーザーが入力した文章（アイデア、脚本、指示、会話）、アップロードした画像、本サービスで生成された画像・動画・音声、制作の履歴。',
        '（5）支払いの情報：残高の購入履歴、利用料金の明細。クレジットカード番号は当社では取得も保存もしません。カード情報は決済事業者が直接取得します。',
        '（6）同意と審査の記録：利用規約に同意した日時とその版、内容の自動審査で止められた日時・種類・入力内容の冒頭部分、アカウントの停止の記録。',
        '（7）お問い合わせの内容。',
      ] },
      { h: '3. 利用目的', p: [
        '1. 本サービスの提供（ログイン、動画の制作、制作物の保存と表示）',
        '2. 利用料金の決済、残高の管理',
        '3. 内容の自動審査、利用規約に反する利用および不正の防止、提供対象外の地域からの利用の確認',
        '4. 本サービスの紹介（利用規約に基づき、当社が選んだ生成物を本サービス上で紹介すること）',
        '5. お問い合わせへの対応、重要なお知らせの送付',
        '6. 本サービスの改善、個人を特定できない形での統計の作成',
        '7. 法令に基づく対応',
        '当社は、ユーザーの入力内容や生成物を、当社自身の AI モデルの学習には使いません。',
      ] },
      { h: '4. AI モデルの提供事業者への送信', p: [
        '本サービスは、生成と自動審査のために、ユーザーが入力した文章、アップロードした画像、生成された画像を、次の事業者の AI モデルに送信します。送信されたデータは、各事業者の規約に従って取り扱われます。',
        '・Anthropic, PBC（米国）：脚本の作成、画像の読み取り、内容の自動審査',
        '・OpenAI, L.L.C.（米国）：画像の生成',
        '動画の生成と結合は、当社が管理する日本国内の設備で行います。',
        '入力する文章やアップロードする画像には、必要のない個人情報（氏名、住所、連絡先など）を含めないでください。',
      ] },
      { h: '5. 業務の委託と外国にある事業者', p: [
        '当社は、本サービスの運営のため、次の事業者に情報の取扱いを委託しています。',
        '・Supabase, Inc.（米国）：アカウントの管理。データの保存場所は日本（東京）',
        '・Cloudflare, Inc.（米国）：サーバー、データベース、ファイルの保存、通信の中継。保存場所はアジア太平洋地域ほか',
        '・Stripe, Inc.（米国）：クレジットカード決済',
        '・Google LLC（米国）：Google アカウントでのログイン',
        '・LINEヤフー株式会社（日本）：LINE アカウントでのログイン',
        '・前項の AI モデルの提供事業者',
        '米国の個人情報保護制度については、個人情報保護委員会が公表している「外国における個人情報の保護に関する制度等の調査」をご参照ください。当社は、各事業者の規約と公表されている安全対策を確認したうえで委託しています。',
      ] },
      { h: '6. 第三者への提供', p: [
        '当社は、前二項の場合のほか、次の場合を除き、本人の同意なく個人情報を第三者に提供しません。',
        '1. 法令に基づく場合（違法の疑いがある内容について、関係機関の求めに応じて記録を提出する場合を含みます）',
        '2. 人の生命、身体または財産の保護に必要で、本人の同意を得ることが難しい場合',
        '3. 児童の健全な育成の推進に特に必要で、本人の同意を得ることが難しい場合',
        'なお、当社が利用規約に基づいて生成物を本サービス上で紹介する場合、その生成物は誰でも見られる状態になります。紹介にあたり、ユーザーのメールアドレスは表示しません。',
      ] },
      { h: '7. 保存する期間', p: [
        '1. アカウントの情報、プロフィール、制作の内容は、退会まで保存し、退会後は当社所定の期間の経過後に削除します。',
        '2. 支払いの情報、同意と審査の記録は、法令上の義務の履行および不正の防止のため、退会後も必要な期間保存します。',
        '3. 利用規約に基づいて当社が紹介に利用している生成物は、退会後も利用を続けることがあります。',
      ] },
      { h: '8. 安全管理措置', p: [
        '1. 通信の暗号化：本サービスとの通信はすべて暗号化しています。',
        '2. アクセスの制限：管理画面は、社内の限られた担当者が、会社のネットワークからのみ利用できます。担当者の操作は記録しています。',
        '3. 秘密情報の管理：外部の事業者の認証情報はプログラムやデータベースに保存せず、ブラウザにも送りません。',
        '4. 外国の制度の把握：委託先の所在国の制度を確認しています。',
      ] },
      { h: '9. 開示、訂正、利用停止等のご請求', p: [
        'ご本人から、保有個人データの利用目的の通知、開示、訂正・追加・削除、利用停止・消去、第三者提供の停止のご請求があった場合、ご本人であることを確認したうえで、法令に従い遅滞なく対応します。下記の窓口までご連絡ください。プロフィールは、設定画面からご自身で変更できます。',
      ] },
      { h: '10. Cookie 等の利用', p: [
        '本サービスは、ログイン状態を保つために Cookie を、言語や画面の設定を覚えるためにブラウザの保存領域を使います。これらは本サービスの提供に必要なもので、広告には使いません。現在、アクセス解析ツールや広告配信ツールは使っていません。',
      ] },
      { h: '11. 18歳未満の方', p: [
        '本サービスは18歳以上の方を対象としており、18歳未満の方の情報を、そうと知りながら取得することはありません。',
      ] },
      { h: '12. お問い合わせ窓口', p: [
        '株式会社Ｍｅｔａｗａｒｅ　個人情報お問い合わせ窓口',
        'メール：info@metaware.group',
      ] },
      { h: '13. 改定', p: [
        '当社は、必要に応じて本ポリシーを改定します。重要な変更がある場合は、本サービス上でお知らせします。',
        '本ポリシーは日本語を正本とします。他の言語の文面は参考のための翻訳です。',
      ] },
    ],
    foot: ['2026年12月25日　制定'],
  },

  zh: {
    title: '隐私政策',
    intro: ['株式会社Ｍｅｔａｗａｒｅ（以下称“本公司”）就 AI 视频制作服务“{name}”（以下称“本服务”）中个人信息及其他用户信息的处理规定如下。', '本页是日文《プライバシーポリシー》的中文译文，仅供阅读参考；两者有出入时，以日文版为准。'],
    sections: [
      { h: '1. 经营者', p: [
        '株式会社Ｍｅｔａｗａｒｅ　〒150-0001 东京都涩谷区神宫前六丁目23番4号 桑野大厦2层　代表取缔役 神仲俊明',
      ] },
      { h: '2. 取得的信息', p: [
        '（1）账号信息：邮箱、显示名。用 Google 或 LINE 登录时，会从该外部服务收到显示名、头像和账号标识（LINE 登录不会收到邮箱）。密码由本公司的账号系统管理，本服务的服务器不接收密码。',
        '（2）个人资料：用户自愿填写的显示名、头像、自我介绍、国家和城市、职业、使用目的、经验程度。',
        '（3）使用记录：注册时间、登录时间和方式、IP 地址、浏览器种类、语言设置。',
        '（4）制作内容：用户输入的文字（创意、脚本、指示、对话）、上传的图片、在本服务中生成的图片、视频和声音，以及制作历史。',
        '（5）支付信息：余额的购买记录、费用明细。本公司不取得也不保存信用卡号，卡信息由支付服务商直接取得。',
        '（6）同意与审查记录：同意使用条款的时间和版本，被内容自动审查拦下的时间、种类和输入内容的开头部分，账号停用的记录。',
        '（7）咨询的内容。',
      ] },
      { h: '3. 使用目的', p: [
        '1. 提供本服务（登录、制作视频、保存和显示制作内容）',
        '2. 结算费用、管理余额',
        '3. 内容自动审查，防止违反使用条款的使用和不正当行为，确认是否来自不提供服务的地区',
        '4. 介绍本服务（依据使用条款，在本服务内展示本公司选出的生成物）',
        '5. 回复咨询、发送重要通知',
        '6. 改进本服务，制作无法识别个人的统计',
        '7. 依法应对',
        '本公司不会把用户的输入内容和生成物用于训练本公司自己的 AI 模型。',
      ] },
      { h: '4. 向 AI 模型提供方发送', p: [
        '为了生成和自动审查，本服务会把用户输入的文字、上传的图片和生成的图片发送给下列企业的 AI 模型。发送的数据按各企业的条款处理。',
        '・Anthropic, PBC（美国）：写脚本、读取图片、内容自动审查',
        '・OpenAI, L.L.C.（美国）：生成图片',
        '视频的生成和合成在本公司管理的日本国内设备上进行。',
        '请不要在输入的文字或上传的图片里放入不必要的个人信息（姓名、住址、联系方式等）。',
      ] },
      { h: '5. 业务委托与境外企业', p: [
        '为运营本服务，本公司把信息的处理委托给下列企业：',
        '・Supabase, Inc.（美国）：账号管理。数据保存在日本（东京）',
        '・Cloudflare, Inc.（美国）：服务器、数据库、文件保存、通信中转。保存地点为亚太地区等',
        '・Stripe, Inc.（美国）：信用卡支付',
        '・Google LLC（美国）：Google 账号登录',
        '・LINEヤフー株式会社（日本）：LINE 账号登录',
        '・上一项所列的 AI 模型提供方',
        '关于美国的个人信息保护制度，请参阅日本个人信息保护委员会公布的《外国における個人情報の保護に関する制度等の調査》。本公司在确认各企业的条款和公开的安全措施后进行委托。',
      ] },
      { h: '6. 向第三方提供', p: [
        '除前两项的情形外，本公司只在下列情形下未经本人同意向第三方提供个人信息：',
        '1. 依据法律（包括对涉嫌违法的内容，应有关机关的要求提交记录）',
        '2. 为保护人的生命、身体或财产所必需，且难以取得本人同意',
        '3. 为促进儿童健康成长特别必需，且难以取得本人同意',
        '另外，本公司依据使用条款在本服务内展示生成物时，该生成物任何人都能看到。展示时不显示用户的邮箱。',
      ] },
      { h: '7. 保存期间', p: [
        '1. 账号信息、个人资料和制作内容保存到注销为止，注销后经过本公司规定的期间后删除。',
        '2. 支付信息、同意与审查记录，为履行法律义务和防止不正当行为，注销后仍保存必要的期间。',
        '3. 本公司依据使用条款用于展示的生成物，注销后可能继续使用。',
      ] },
      { h: '8. 安全管理措施', p: [
        '1. 通信加密：与本服务的通信全部加密。',
        '2. 访问限制：管理后台只有公司内少数负责人能用，并且只能从公司网络使用。负责人的操作都有记录。',
        '3. 机密信息的管理：外部企业的认证信息不保存在程序和数据库里，也不发送给浏览器。',
        '4. 了解境外制度：已确认受托企业所在国的制度。',
      ] },
      { h: '9. 查阅、更正、停止使用等请求', p: [
        '本人请求告知使用目的、查阅、更正、追加、删除、停止使用、停止向第三方提供所持有的个人数据时，本公司在确认是本人后，依法及时处理。请联系下面的窗口。个人资料可以在设置页面自行修改。',
      ] },
      { h: '10. Cookie 等的使用', p: [
        '本服务用 Cookie 保持登录状态，用浏览器的存储记住语言和页面设置。这些是提供本服务所必需的，不用于广告。目前没有使用访问分析工具和广告投放工具。',
      ] },
      { h: '11. 未满 18 岁的人', p: [
        '本服务面向年满 18 岁的人，不会在知情的情况下取得未满 18 岁的人的信息。',
      ] },
      { h: '12. 联系窗口', p: [
        '株式会社Ｍｅｔａｗａｒｅ　个人信息咨询窗口',
        '邮箱：info@metaware.group',
      ] },
      { h: '13. 修订', p: [
        '本公司会在必要时修订本政策。有重要变更时，会在本服务内通知。',
        '本政策以日文为正本，其他语言的文本是供参考的译文。',
      ] },
    ],
    foot: ['2026年12月25日　制定'],
  },

  en: {
    title: 'Privacy Policy',
    intro: ['Metaware Inc. ("we") sets out below how personal information and other information of users is handled in "{name}", a service for making videos with AI (the "Service").', 'This page is an English translation of the Japanese policy, given for reading. Where the two differ, the Japanese text applies.'],
    sections: [
      { h: '1. Operator', p: [
        'Metaware Inc. (株式会社Ｍｅｔａｗａｒｅ), 〒150-0001 東京都渋谷区神宮前六丁目23番4号 桑野ビル2階 (Jingumae 6-23-4, Shibuya-ku, Tokyo, Japan). Representative Director: 神仲俊明',
      ] },
      { h: '2. Information we collect', p: [
        '(1) Account: e-mail address and display name. When you sign in with Google or LINE we receive from that service your display name, profile picture and an account identifier (with LINE we do not receive an e-mail address). Passwords are kept by our account system; the servers of the Service never receive them.',
        '(2) Profile: what you choose to enter: display name, picture, a few words about yourself, country and city, occupation, what you use the Service for, and your level of experience.',
        '(3) Records of use: when you registered, when and how you signed in, IP address, type of browser, language setting.',
        '(4) What you make: the text you enter (ideas, scripts, instructions, chat), the pictures you upload, the pictures, videos and sound generated in the Service, and the history of your work.',
        '(5) Payments: the record of balance purchases and of what each step cost. We neither receive nor store card numbers; the payment company collects card details directly.',
        '(6) Records of agreement and of the check: when you agreed to the terms of use and which version; when the automatic content check stopped something, of which kind, and the first part of the input; records of an account being stopped.',
        '(7) What you write to us.',
      ] },
      { h: '3. What we use it for', p: [
        '1. Providing the Service (signing in, making videos, keeping and showing what was made)',
        '2. Settling prices and keeping the balance',
        '3. The automatic content check, preventing use against the terms and misuse, and checking for use from regions the Service is not offered in',
        '4. Presenting the Service (showing output we have chosen in the Service, as the terms of use provide)',
        '5. Answering questions and sending important notices',
        '6. Improving the Service and making statistics that do not identify anyone',
        '7. Doing what the law requires',
        'We do not use your input or output to train AI models of our own.',
      ] },
      { h: '4. Sending to the providers of AI models', p: [
        'For generating and for the automatic check, the Service sends the text you enter, the pictures you upload and the pictures generated to the AI models of the following companies. The data sent is handled under each company\'s own terms.',
        '· Anthropic, PBC (United States): writing scripts, reading pictures, the automatic content check',
        '· OpenAI, L.L.C. (United States): generating pictures',
        'Videos are generated and joined on equipment we manage in Japan.',
        'Please do not put personal information that is not needed (names, addresses, contact details and the like) into the text you enter or the pictures you upload.',
      ] },
      { h: '5. Companies we entrust work to, and companies abroad', p: [
        'To run the Service we entrust the handling of information to these companies:',
        '· Supabase, Inc. (United States): account management. Data is stored in Japan (Tokyo)',
        '· Cloudflare, Inc. (United States): servers, database, file storage, relaying traffic. Stored in the Asia-Pacific region and elsewhere',
        '· Stripe, Inc. (United States): credit card payments',
        '· Google LLC (United States): signing in with a Google account',
        '· LY Corporation (LINEヤフー株式会社, Japan): signing in with a LINE account',
        '· The providers of AI models named in the section above',
        'For the personal information protection system of the United States, see the survey of foreign systems published by the Personal Information Protection Commission of Japan. We entrust work after checking each company\'s terms and published security measures.',
      ] },
      { h: '6. Giving information to others', p: [
        'Apart from the two sections above, we give personal information to others without your consent only:',
        '1. where the law requires it (including handing over records to the authorities, at their request, about content suspected of breaking the law)',
        '2. where it is needed to protect a person\'s life, body or property and consent is hard to obtain',
        '3. where it is specially needed for the sound upbringing of children and consent is hard to obtain',
        'When we show an output in the Service as the terms of use provide, anyone can see that output. Your e-mail address is not shown with it.',
      ] },
      { h: '7. How long we keep it', p: [
        '1. Account information, profile and what you made are kept until you leave, and deleted once the period we set has passed after that.',
        '2. Payment information and the records of agreement and of the check are kept after you leave for as long as needed to meet legal duties and to prevent misuse.',
        '3. Output we use for presenting the Service under the terms of use may stay in use after you leave.',
      ] },
      { h: '8. Security measures', p: [
        '1. Encryption: all traffic with the Service is encrypted.',
        '2. Limited access: the administration pages can be used only by a few people in the company, and only from the company network. What they do is recorded.',
        '3. Secrets: credentials of outside companies are not stored in the program or the database and are never sent to a browser.',
        '4. Foreign systems: we have looked at the systems of the countries where the entrusted companies are.',
      ] },
      { h: '9. Requests to see, correct or stop the use of your data', p: [
        'When you ask to be told the purpose of use of the personal data we hold, to see it, to have it corrected, added to or deleted, to have its use stopped or to have it no longer given to others, we confirm that you are the person concerned and then act without delay as the law requires. Please write to the contact below. You can change your profile yourself on the settings page.',
      ] },
      { h: '10. Cookies and similar', p: [
        'The Service uses a cookie to keep you signed in and the browser\'s storage to remember language and page settings. These are needed to provide the Service and are not used for advertising. No analytics or advertising tools are in use at present.',
      ] },
      { h: '11. People under 18', p: [
        'The Service is for people aged 18 or older. We do not knowingly collect information of people under 18.',
      ] },
      { h: '12. Contact', p: [
        'Metaware Inc., personal information desk',
        'E-mail: info@metaware.group',
      ] },
      { h: '13. Changes', p: [
        'We revise this policy when needed. An important change is announced in the Service.',
        'The Japanese text is the original of this policy. Texts in other languages are translations for reference.',
      ] },
    ],
    foot: ['Established 25 December 2026'],
  },
};
