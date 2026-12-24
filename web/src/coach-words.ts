// The words the pages use to teach: every choice a shot is made of in plain language, what a director's
// assistant would point out, and what to look at in each step. The values match server/craft.ts.

import type { Lang } from './i18n';

type W = Record<Lang, string>;
const w = (ja: string, zh: string, en: string): W => ({ ja, zh, en });

export type CraftField = 'size' | 'angle' | 'move' | 'cut' | 'purpose';
export const CRAFT_FIELDS: CraftField[] = ['size', 'angle', 'move', 'cut', 'purpose'];

export const FIELD_NAME: Record<CraftField, W> = {
  size: w('どのくらい寄るか', '离多近', 'How close'),
  angle: w('どこから見るか', '从哪儿看', 'Seen from'),
  move: w('カメラの動き', '镜头怎么动', 'Camera movement'),
  cut: w('つなぎ方', '接法', 'Join'),
  purpose: w('このカットの役目', '这个镜头的任务', 'What it is for'),
};

/** For each value: the name a beginner reads, and what it does to the viewer. */
export const CRAFT: Record<CraftField, Record<string, { name: W; does: W }>> = {
  size: {
    wide: { name: w('遠くから全体', '远远地看全景', 'Far, the whole place'), does: w('どこにいるかが分かる。広さ、静けさ、ひとりぼっちの感じも出せる。', '让人知道这是哪儿。也能表现开阔、安静或孤单。', 'Shows where we are. Also gives scale, calm or loneliness.') },
    full: { name: w('全身が入る', '全身入镜', 'Head to toe'), does: w('人物の動きと、まわりとの関係が見える。', '看得清人物的动作，以及和周围的关系。', 'Shows what the figure does and how it stands in the place.') },
    medium: { name: w('腰から上', '半身', 'Waist up'), does: w('会話やしぐさに向く、いちばん普通の距離。', '最常用的距离，适合对话和小动作。', 'The everyday distance, good for talk and gestures.') },
    close: { name: w('顔に寄る', '凑近看脸', 'Close on the face'), does: w('気持ちが伝わる。いちばん大事な瞬間に使う。', '把情绪传给观众。留给最重要的时刻。', 'Carries the feeling. Keep it for the moment that matters most.') },
    detail: { name: w('物や手もとのアップ', '特写一个细节', 'One detail, very close'), does: w('「これが大事」と指さす。手、目、小さな物など。', '等于指给观众看“这个很重要”：一只手、一双眼睛、一件小东西。', 'Points at the one thing that matters: a hand, an eye, a small object.') },
  },
  angle: {
    eye: { name: w('目の高さ', '平视', 'Eye level'), does: w('自然で落ち着いた見え方。', '自然、平稳。', 'Natural and neutral.') },
    low: { name: w('下から見上げる', '从下往上', 'From below'), does: w('大きく、強く、たのもしく見える。', '显得高大、有力量。', 'Makes the subject look big and strong.') },
    high: { name: w('上から見下ろす', '从上往下', 'From above'), does: w('小さく、弱く、さびしく見える。', '显得渺小、无助、孤单。', 'Makes the subject look small, weak or alone.') },
    top: { name: w('真上から', '正上方俯瞰', 'Straight down'), does: w('地図のように全体の配置が分かる。ふしぎな印象にもなる。', '像看地图一样看清布局，也有点不寻常的感觉。', 'Shows the layout like a map; a little strange.') },
    shoulder: { name: w('肩ごしに', '越过肩膀', 'Over a shoulder'), does: w('ふたりが向き合っている感じが出る。会話に向く。', '有两个人面对面的感觉，适合对话。', 'Puts us beside one figure looking at another: made for talk.') },
  },
  move: {
    still: { name: w('動かさない', '不动', 'Still'), does: w('落ち着いて見せる。動きは人物にまかせる。', '安安静静地看，让人物自己动。', 'Lets us look calmly; the figures do the moving.') },
    push: { name: w('ゆっくり近づく', '慢慢推近', 'Slowly closer'), does: w('気持ちが高まる。注目させたいときに。', '情绪慢慢升起来，把注意力拉过去。', 'Feeling grows; draws attention in.') },
    pull: { name: w('ゆっくり離れる', '慢慢拉远', 'Slowly back'), does: w('まわりが見えてくる。終わりや、おどろきの種明かしに。', '周围渐渐露出来，适合结尾或揭晓。', 'Reveals the surroundings; good for an ending or a surprise.') },
    pan: { name: w('横に見わたす', '横着扫过去', 'Across the place'), does: w('場所の広がりを見せる。', '带观众看一遍这个地方。', 'Takes us across the place.') },
    follow: { name: w('人物についていく', '跟着人物走', 'With the figure'), does: w('いっしょに動いている気分になる。', '好像和人物一起在走。', 'We travel along with the figure.') },
    orbit: { name: w('まわりを回る', '绕着转', 'Around the subject'), does: w('主役をきわ立たせる。特別な瞬間に。', '突出主角，用在特别的时刻。', 'Sets the subject apart; for a special moment.') },
    handheld: { name: w('手持ちでゆれる', '手持晃动', 'Shaky, by hand'), does: w('その場にいるような、落ち着かない感じ。', '像身在现场，也带一点紧张不安。', 'Feels like being there; a little uneasy.') },
  },
  cut: {
    cut: { name: w('そのまま切り替え', '直接切换', 'Straight cut'), does: w('ふつうのつなぎ方。テンポが保てる。', '最普通的接法，节奏不断。', 'The ordinary join; keeps the pace.') },
    fade: { name: w('黒からふわっと', '从黑里淡入', 'Out of black'), does: w('時間や場所が大きく変わるとき、または最初のカットに。', '时间或地点有大的跳跃时，或者全片第一个镜头。', 'For the first shot, or a real jump in time or place.') },
    dissolve: { name: w('ゆっくり重ねる', '叠化', 'Dissolve'), does: w('前の絵が次の絵にとけていく。時間がやさしく流れる感じ。', '前一个画面慢慢化成后一个，时间像水一样流过去。', 'One picture melts into the next; time flows gently.') },
    flash: { name: w('白く光ってつなぐ', '闪白', 'Flash of white'), does: w('一瞬まっ白になる。夢・思い出・強いおどろきの合図。', '画面闪成一片白，是回忆、梦境或强烈冲击的信号。', 'The screen goes white for a moment: a memory, a dream, a shock.') },
    wipe: { name: w('横からぬぐう', '划像', 'Wipe'), does: w('新しい絵が横から入ってきて、前の絵をぬぐい取る。軽くて楽しい。', '新画面从一侧扫进来，把旧画面擦掉，轻快、有趣。', 'The new picture sweeps in from the side; light and playful.') },
    slide: { name: w('押し出してつなぐ', '滑动推出', 'Slide'), does: w('新しい絵が前の絵を押し出す。いきおいよく場所が変わる。', '新画面把旧画面整个推出去，换地点换得干脆有劲。', 'The new picture pushes the old one out; a change of place with energy.') },
    match: { name: w('形をそろえてつなぐ', '匹配剪辑', 'Match cut'), does: w('前のカットの形と、次のカットの形をそろえる。はっとする気持ちよさ。', '前一个镜头的形状和后一个镜头的形状对上，接得漂亮，让人眼前一亮。', 'A shape at the end of one shot is repeated at the start of the next: a small delight.') },
    action: { name: w('動きでつなぐ', '动作接动作', 'Cut on action'), does: w('動きの途中で切り替えると、つなぎ目が見えなくなる。', '在动作进行到一半时切换，观众几乎看不出接缝。', 'Cutting in the middle of a movement hides the join.') },
    cover: { name: w('さえぎってつなぐ', '遮挡转场', 'Wipe by cover'), does: w('何かがカメラの前を横切り、かくれた一瞬に場面が変わる。', '有东西从镜头前划过，趁遮住画面的一瞬间换了场。', 'Something passes the lens, and behind it the scene has changed.') },
  },
  purpose: {
    place: { name: w('場所を見せる', '交代环境', 'Show the place'), does: w('', '', '') },
    action: { name: w('動きを見せる', '表现动作', 'Show an action'), does: w('', '', '') },
    feeling: { name: w('気持ちを見せる', '表现情绪', 'Show a feeling'), does: w('', '', '') },
    talk: { name: w('会話', '对话', 'Talk'), does: w('', '', '') },
    detail: { name: w('大事な物を見せる', '指出关键细节', 'Point at a detail'), does: w('', '', '') },
    ending: { name: w('しめくくり', '收尾', 'Close the film'), does: w('', '', '') },
  },
};

/** What the check of the script says, by its code. {n} is the shot's number. */
export const ADVICE: Record<string, W> = {
  no_place: w('この場所が初めて出てくるカットです。まず遠くから全体を見せると、どこにいるのかが分かります。', '这是这个地点第一次出现。先给一个全景，观众才知道这是哪儿。', 'This is the first time we see this place. Start far, so the viewer knows where we are.'),
  same_size: w('同じ距離のカットが 3 つ続いています。寄るか引くかすると、見ていて飽きません。', '连续三个镜头都是同样的远近。拉近或拉远一下，观众才不会看腻。', 'Three shots in a row at the same distance. Go closer or farther to keep it alive.'),
  jump: w('前のカットと、距離も角度も人物も同じです。つなぐと絵が「とぶ」ように見えます。角度か距離を変えましょう。', '和上一个镜头的远近、角度、人物都一样，接在一起画面会“跳”一下。换个角度或远近。', 'Same distance, angle and people as the shot before: the join will look like a jump. Change the angle or the distance.'),
  fade_inside: w('同じ場所の途中で「黒から」始まっています。時間がとんだように見えるので、ふつうの切り替えがおすすめです。', '同一个地点中间用了“从黑里淡入”，看起来像时间跳了。建议直接切换。', 'A fade in the middle of one place reads as a jump in time. A straight cut is better here.'),
  all_still: w('どのカットもカメラが止まっています。大事なところで 1〜2 回、ゆっくり近づく動きを入れると生き生きします。', '所有镜头的镜头都没动。在重要的地方加一两次“慢慢推近”，片子会活起来。', 'The camera never moves. One or two slow moves closer at the important moments bring the film to life.'),
  no_close: w('顔に寄るカットがひとつもありません。いちばん気持ちが動くところを 1 つ選んで寄ってみましょう。', '全片没有一个凑近看脸的镜头。挑出情绪最强的那一刻，凑近一次。', 'No shot goes close to a face. Pick the moment with the most feeling and go close once.'),
  flat: w('全部のカットが同じ距離です。遠い・近いのメリハリをつけましょう。', '所有镜头远近都一样。安排一些远和近的对比。', 'Every shot is at the same distance. Mix far and close.'),
  talk_long: w('このカットはセリフが長く、時間内に言い切れないかもしれません。セリフを短くするか、秒数をのばしましょう。', '这个镜头的台词偏长，时间内可能说不完。缩短台词，或者加长秒数。', 'The lines may not fit into this shot. Shorten them or make the shot longer.'),
  talk_many: w('このカットはセリフの数が多めです。1 カットに 1〜2 言が聞きやすいです。', '这个镜头的台词句数偏多。一个镜头一两句最容易听清。', 'Many lines for one shot. One or two per shot are easiest to follow.'),
  length_off: w('カットの合計時間が、決めた長さと大きくずれています。', '所有镜头加起来的时间，和设定的片长差得比较多。', 'The shots add up to a length well off the one you chose.'),
};

/** For each step: what is being made, what to look at, and when to say yes. */
export const STEP_GUIDE: Record<string, { what: W; look: W; ok: W }> = {
  script: {
    what: w('まず物語を「カット」の順番に書き出します。ここが全体の設計図です。', '先把故事按“镜头”的顺序写出来。这是整部片子的设计图。', 'First the story is written out shot by shot. This is the plan of the whole film.'),
    look: w('話の流れは思ったとおりか。登場人物と場所は合っているか。各カットの「なぜこう撮るか」も読んでみてください。', '故事的走向是不是你想要的；角色和地点对不对。也读一读每个镜头的“为什么这样拍”。', 'Is the story what you meant? Are the characters and places right? Read each shot’s “why it is filmed this way” too.'),
    ok: w('ここで直すのがいちばん安上がりです。納得できたら確定します。', '在这一步修改最省点数。满意了再确认。', 'Changes are cheapest here. Confirm when you are happy.'),
  },
  characters: {
    what: w('登場人物の見た目を 1 枚ずつ決めます。', '给每个角色定下长相，一人一张。', 'Each character gets one settled picture.'),
    look: w('顔、髪、服、色。あとの全カットはこの絵をお手本に描かれます。', '脸、头发、衣服、颜色。后面所有镜头都照这张画。', 'Face, hair, clothes, colours. Every later shot is drawn after this picture.'),
    ok: w('「この子だ」と思えたら確定。ちがうと思ったら言葉で直すか、自分の画像を使えます。', '觉得“就是它”就确认。不对的话可以用文字改，或者用自己的图。', 'Confirm when it is the one. If not, ask for a change in words or bring your own picture.'),
  },
  scenes: {
    what: w('物語の舞台になる場所の絵を決めます。', '定下故事发生的地点的样子。', 'Each place of the story gets one settled picture.'),
    look: w('時間帯、明るさ、広さ、置いてある物。人物は入りません。', '时间、明暗、大小、摆了什么东西。画里不出现人物。', 'Time of day, light, size, what stands where. No people in it.'),
    ok: w('物語の雰囲気に合っていれば確定します。', '气氛和故事合拍就确认。', 'Confirm when it fits the mood of the story.'),
  },
  storyboard: {
    what: w('各カットの「最初の 1 コマ」を描きます。映像にする前の下見です。', '给每个镜头画出“第一帧”。这是做成视频前的预览。', 'The first frame of every shot is drawn: a preview before anything moves.'),
    look: w('人物は設定どおりか。右と左の位置が前のカットと入れ替わっていないか。寄り・引きは気持ちに合っているか。', '人物和定稿一致吗；左右位置和上一个镜头有没有反过来；远近和情绪合不合。', 'Do the characters match their designs? Do they keep their sides from shot to shot? Does the distance fit the feeling?'),
    ok: w('映像づくりはいちばん費用がかかります。ここで納得してから進みましょう。', '下一步做视频最花钱，在这里看满意了再往下走。', 'Video costs the most. Be happy here before going on.'),
  },
  videos: {
    what: w('1 コマずつを動く映像にします。声と音もいっしょに作られます。', '把每一帧变成会动的视频，声音也一起生成。', 'Each frame is brought to life, with voices and sound.'),
    look: w('動きは自然か。セリフは合っているか。画面に余計な文字が出ていないか。', '动作自然吗；台词对吗；画面上有没有多余的文字。', 'Is the movement natural? Are the words right? Is there any stray text on screen?'),
    ok: w('気になるカットだけ作り直せます。全部そろったら確定します。', '只重做不满意的那个镜头就行。都好了再确认。', 'Only the shot that bothers you needs making again. Confirm when all are good.'),
  },
  sound: {
    what: w('全体に流れる音楽を作ります。', '做一段贯穿全片的音乐。', 'Music for the whole film is made.'),
    look: w('物語の気分に合っているか。セリフのじゃまになっていないか。', '和故事的情绪合不合；会不会盖住台词。', 'Does it fit the mood? Does it leave room for the voices?'),
    ok: w('合っていれば確定します。', '合适就确认。', 'Confirm when it fits.'),
  },
  final: {
    what: w('すべてのカットを順番につないで 1 本にします。', '把所有镜头按顺序接成一部完整的片子。', 'All shots are joined in order into one film.'),
    look: w('通して見て、退屈なところ、早すぎるところ、気持ちが伝わらないところはないか。', '从头到尾看一遍：有没有无聊的地方、太快的地方、情绪没传到的地方。', 'Watch it through: is any part dull, too fast, or without feeling?'),
    ok: w('気になるところは、右下の欄に感じたままの言葉で書けば、直し方を提案します。', '有不满意的地方，在右下角用自己的感受写出来，就会给出修改方案。', 'Say what bothers you in your own words in the box at the lower right, and a way to fix it is proposed.'),
  },
};

/** Things a viewer says after watching, as one-press starts of a request. */
export const AFTER: W[] = [
  w('全体的に平たんで、盛り上がりがない', '整体太平淡，没有起伏', 'It is flat, nothing builds'),
  w('テンポが速すぎる', '节奏太快了', 'It moves too fast'),
  w('テンポがおそくて、だれる', '节奏太慢，有点拖', 'It drags'),
  w('最後があっけない', '结尾太突然', 'The ending is too sudden'),
  w('主人公の気持ちが伝わってこない', '感受不到主角的情绪', 'I do not feel what the lead feels'),
  w('どこで何が起きているのか分かりにくい', '看不太懂在哪里发生了什么', 'It is hard to tell what happens where'),
];

/** The questions asked before a script is written. Each answer is optional. */
export const BRIEF: { id: string; ask: W; picks: W[]; label: string }[] = [
  { id: 'who', label: 'Audience', ask: w('だれに見せますか', '给谁看', 'Who is it for?'), picks: [w('小さな子ども', '小朋友', 'Small children'), w('家族や友だち', '家人和朋友', 'Family and friends'), w('お客さま', '顾客', 'Customers'), w('SNS を見る人', '刷社交媒体的人', 'People on social media')] },
  { id: 'feel', label: 'Feeling to leave', ask: w('見たあと、どんな気持ちになってほしいですか', '看完以后，希望观众是什么心情', 'How should people feel afterwards?'), picks: [w('あたたかい', '温暖', 'Warm'), w('わくわく', '兴奋期待', 'Excited'), w('くすっと笑える', '会心一笑', 'Amused'), w('じーんとくる', '被打动', 'Moved'), w('なるほどと思う', '学到东西', 'Taught something')] },
  { id: 'lead', label: 'Lead and what the lead wants', ask: w('主人公はだれで、何をしたいのですか', '主角是谁，想做什么', 'Who is the lead, and what does the lead want?'), picks: [] },
  { id: 'end', label: 'Ending', ask: w('最後はどうなりますか', '结局怎么样', 'How does it end?'), picks: [w('うまくいく', '圆满成功', 'It works out'), w('少しさびしいけれど前向き', '有点伤感但向前看', 'A little sad but hopeful'), w('意外なオチ', '出人意料的反转', 'A twist'), w('おまかせ', '交给 AI', 'You decide')] },
  { id: 'must', label: 'Must appear', ask: w('かならず入れたい場面や物はありますか', '有没有一定要出现的画面或东西', 'Anything that must appear?'), picks: [] },
];
