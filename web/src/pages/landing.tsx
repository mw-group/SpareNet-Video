import { Clapperboard, Coins, GraduationCap, SlidersHorizontal, UsersRound, Zap } from 'lucide-react';
import { type ReactNode } from 'react';
import { useT, type Lang } from '../i18n';
import { STYLES } from '../styles';
import { FILM_TECHNIQUES, SHOT_TECHNIQUES } from '../techniques';
import { cx } from '../ui';
import { Film, PromptBox, WorkCard, keep, useWorks } from './works';

// The page a visitor sees before signing in: what the service is, how it works, and a way in.
// Its sentences live here, not in the app's text table, because nothing else uses them.

type W = Record<Lang, string>;
const w = (ja: string, zh: string, en: string): W => ({ ja, zh, en });

const TEXT = {
  navHow: w('つくり方', '怎么做', 'How it works'),
  navWhy: w('特長', '特点', 'Why'),
  navStyles: w('スタイル', '风格', 'Styles'),
  navWorks: w('作品', '作品', 'Films'),
  navCredits: w('クレジット', '点数', 'Credits'),
  signIn: w('ログイン', '登录', 'Sign in'),
  start: w('つくりはじめる', '开始制作', 'Start making'),
  workspace: w('ワークスペースへ', '进入工作台', 'Open workspace'),
  badge: w('AI アニメーション制作', 'AI 动画制作', 'AI animation maker'),
  h1a: w('監督じゃなくても、', '不是导演，', 'Not a director?'),
  h1b: w('思いどおりのアニメが作れる。', '也能做出想要的动画。', 'Make the film you imagine.'),
  lead: w('ひとことのアイデアから、脚本・キャラクター・絵コンテ・動画・完成まで。プロの演出テクニックを選びながら、一歩ずつ案内します。',
    '从一句话的想法出发，脚本、角色、分镜、视频到成片。边选专业的导演手法，边一步一步带你做完。',
    'From a one-line idea to script, characters, storyboard, clips and a finished film. Pick from professional techniques as you are guided step by step.'),
  oneLine: w('ひとこと書くだけ。あとは一歩ずつ案内します。', '写一句话就行，后面一步一步带你做。', 'One sentence is enough. You are guided from there.'),
  see: w('つくり方を見る', '看看怎么做', 'See how it works'),
  heroNote: w('この動画は、ひとことの入力から全自動で作られました（約 2 分）。', '这段视频由一句话全自动生成（约 2 分钟）。', 'This film was made hands-off from one sentence, in about two minutes.'),
  heroIdea: w('小さなペンギンが、はじめて海にとびこむ', '小企鹅第一次跳进大海', 'A little penguin dives into the sea for the first time'),
  howTitle: w('6 つのステップで、アイデアが動画に', '六步，把想法变成视频', 'Six steps from idea to film'),
  howLead: w('各ステップで内容を確認して直せます。おまかせで最後まで進めることもできます。', '每一步都可以看过再改，也可以交给它一路做到底。', 'Look and change at every step, or let it run to the end by itself.'),
  whyTitle: w('はじめてでも、いい作品になる理由', '第一次做，也能做好的原因', 'Why a first film turns out well'),
  stylesTitle: w('{n} 種類のスタイル', '{n} 种风格', '{n} styles'),
  stylesLead: w('アニメ、映画、絵画、クラフト。作りたい雰囲気をカードで選ぶだけ。', '动画、电影、绘画、手工。想要什么感觉，点卡片就行。', 'Animation, film, painting, craft. Choose the mood from cards.'),
  techTitle: w('演出テクニックを、カードで学んで使う', '导演手法，看卡片就会用', 'Learn the craft from cards, and use it'),
  techLead: w('「どんな効果があるか」「いつ使うか」が分かるカードが {n} 枚。選ぶだけで作品に反映されます。', '{n} 张卡片，讲清楚“有什么效果”“什么时候用”。选了就用到作品里。', '{n} cards that say what each technique does and when to use it. Choosing one puts it into your film.'),
  when: w('使いどき：', '什么时候用：', 'When: '),
  worksTitle: w('このサービスで作った動画', '用它做出来的视频', 'Films made here'),
  worksLead: w('どれも、ひとことのアイデアから作られています。「同じように作る」を押すと、その作品の作り方（スタイル、長さ、見せ方、カット割り）で自分の動画を作れます。', '每一部都是从一句话开始的。点“做同款”，就能用这部作品的做法（风格、时长、讲故事的手法、镜头拍法）来做你自己的视频。', 'Each one began as a single sentence. "Make the same kind" starts your own film with the way that one was made: look, length, way of telling and shot plan.'),
  creditsTitle: w('クレジットについて', '关于点数', 'About credits'),
  creditsLead: w('動画づくりにはクレジットを使います。作る前に必要なクレジットが分かり、失敗した生成では減りません。', '制作视频要用点数。开始前就能看到需要多少，生成失败不扣点。', 'Making a film uses credits. You see what a step needs before it starts, and a failed generation takes none.'),
  credits1: w('作る前に見積もり', '先看预计点数', 'An estimate first'),
  credits1d: w('長さを決めた時点で、全体のおおよそのクレジットが出ます。', '定好时长，就能看到整部片子大约要多少点数。', 'Set the length and see about what the whole film costs.'),
  credits2: w('直したい所だけ作り直し', '只重做想改的地方', 'Remake only what you change'),
  credits2d: w('1 枚の絵、1 カットだけを作り直せます。変えていない所では減りません。', '可以只重做一张图、一个镜头。没改的地方不用点数。', 'One picture or one shot can be made again. What you leave alone takes none.'),
  credits3: w('履歴がすべて見える', '每一笔都看得到', 'Every charge is listed'),
  credits3d: w('いつ、どのプロジェクトの何に使ったかを一覧できます。', '什么时候、哪个项目、用在了什么上，都有明细。', 'When, in which project and for what: it is all in the list.'),
  endTitle: w('最初の 1 本を作ってみませんか', '来做你的第一部吧', 'Make your first film'),
  endLead: w('アイデアをひとこと書くだけで始められます。', '写下一句想法就能开始。', 'One sentence is enough to begin.'),
  foot: w('SpareNets のアカウントで利用できます。', '使用 SpareNets 账号登录。', 'Sign in with your SpareNets account.'),
  terms: w('利用規約', '使用条款', 'Terms'),
  privacy: w('プライバシー', '隐私政策', 'Privacy'),
};

const STEPS: { name: W; text: W; picture?: string; film?: string }[] = [
  { name: w('脚本', '脚本', 'Script'), text: w('アイデアから、登場人物・場所・カット割りまで書き上げます。', '从想法写出角色、场景和每个镜头。', 'From the idea: the cast, the places and every shot.') },
  { name: w('キャラクター', '角色', 'Characters'), text: w('設定画を作り、全カットで同じ姿を保ちます。', '先定角色设定图，所有镜头保持同一个样子。', 'A design sheet keeps a character the same in every shot.'), picture: '/samples/step-char-c1-design.jpg' },
  { name: w('場所', '场景', 'Places'), text: w('物語の舞台を先に決めて、背景をそろえます。', '先定好故事发生的地方，背景前后一致。', 'The places are settled first, so backgrounds match.'), picture: '/samples/step-scene-s1-main.jpg' },
  { name: w('絵コンテ', '分镜', 'Storyboard'), text: w('1 カットずつ絵で確認。構図やカメラをここで直せます。', '每个镜头先出一张图，构图和镜头在这里改。', 'One picture per shot: fix framing and camera here.'), picture: '/samples/step-shot-k1-board.jpg' },
  { name: w('動画', '视频', 'Clips'), text: w('絵コンテをもとに、音つきの動画にします。', '照着分镜生成带声音的视频片段。', 'Each frame becomes a moving clip with sound.'), picture: '/samples/step-shot-k2-board.jpg' },
  { name: w('完成', '成片', 'Final film'), text: w('カットをつないで 1 本の動画に仕上げます。', '把镜头接起来，合成一部完整的片子。', 'The shots are joined into one film.'), picture: '/samples/penguin.jpg' },
];

const WHY: { icon: ReactNode; name: W; text: W }[] = [
  { icon: <GraduationCap size={20} />, name: w('一歩ずつ教えてくれる', '一步一步教你', 'It teaches as you go'),
    text: w('今のステップで何を見ればいいか、どこを直すと良くなるかを、やさしい言葉で案内します。脚本の弱い所も指摘します。', '每一步该看什么、改哪里会更好，都用大白话告诉你。脚本哪里弱也会指出来。', 'What to look at in each step and what would make it better, in plain words. It also points out weak spots in the script.') },
  { icon: <Zap size={20} />, name: w('全自動でも、自分の手でも', '可以全自动，也可以自己改', 'Hands-off or hands-on'),
    text: w('ボタンひとつで最後まで自動。気になる所は 1 枚の絵、1 カット単位で自由に作り直せます。', '一个按钮自动做到底。不满意的地方，可以只重做那一张图、那一个镜头。', 'One button finishes the film. Anything you do not like can be made again, one picture or one shot at a time.') },
  { icon: <UsersRound size={20} />, name: w('キャラクターがぶれない', '角色不走样', 'Characters stay the same'),
    text: w('設定画と三面図をもとに全カットを作るので、最初から最後まで同じ顔、同じ服です。自分の絵も使えます。', '所有镜头都照设定图和三视图来做，从头到尾同一张脸、同一身衣服。也可以用自己的图。', 'Every shot is made from the design sheet and turnaround, so face and clothes hold from start to end. Your own pictures work too.') },
  { icon: <SlidersHorizontal size={20} />, name: w('キャンバスで全体が見える', '画布上一眼看全', 'The whole film on one canvas'),
    text: w('脚本から完成まで、すべての素材が 1 枚のキャンバスに並びます。どこを変えるとどこに影響するかが分かります。', '从脚本到成片，所有素材排在一张画布上。改了哪里会影响哪里，一目了然。', 'Everything from script to film sits on one canvas. You see what a change will touch.') },
];

const WORKS: { film: string; poster: string; idea: W }[] = [
  { film: '/samples/penguin.mp4', poster: '/samples/penguin.jpg', idea: TEXT.heroIdea },
  { film: '/samples/robot.mp4', poster: '/samples/robot.jpg', idea: w('女の子とロボットが、放課後の公園でにんじんを育てる', '小女孩和机器人放学后在公园种胡萝卜', 'A girl and a robot grow carrots in the park after school') },
  { film: '/samples/cat.mp4', poster: '/samples/cat.jpg', idea: w('屋根の上で飛ぶ練習をする茶トラの猫', '橘猫在屋顶上学飞', 'A ginger cat learns to fly on the rooftops') },
];

const WALL = ['anime', 'pastoral', 'watercolor', 'ink', 'wuxia', 'noir', 'cyberpunk', 'clay', 'papercut', 'pixel', 'ukiyoe', 'film3d'];
const SHOW_SHOT = ['push_face', 'hero_low', 'lonely_high', 'silhouette'];
const SHOW_FILM = ['bookend', 'rule_of_three'];

const GRADIENT = 'bg-[linear-gradient(100deg,#38bdf8,#818cf8_55%,#c084fc)]';

const EXAMPLES: W[] = [
  TEXT.heroIdea,
  w('雨の日がきらいなカエルが、はじめて傘をもらう', '讨厌下雨的小青蛙第一次收到一把伞', 'A frog who hates rain gets its first umbrella'),
  w('深夜のコンビニで、ロボット店員が迷子の猫を助ける', '深夜便利店里，机器人店员帮助一只迷路的猫', 'A robot clerk helps a lost cat in a late-night shop'),
];

/** `enter` is how a visitor gets in: it opens the way to sign in (or, signed in already, the form for a new film). */
export function Landing({ name, langs, enter, signed }: { name: string; langs: ReactNode; enter: () => void; signed?: boolean }) {
  const { lang } = useT();
  const works = useWorks();
  const start = (idea: string) => { keep({ idea }); enter(); };
  const same = (id: string) => { keep({ like: id }); enter(); };
  const examples = EXAMPLES.map((x) => x[lang]);
  const s = (x: W, vars?: Record<string, string | number>) => (vars ? x[lang].replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k]) : all)) : x[lang]);
  const go = (id: string) => () => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const title = 'text-center text-2xl font-semibold tracking-tight sm:text-3xl';
  const lead = 'mx-auto mt-3 max-w-2xl text-center text-sm leading-relaxed text-dim sm:text-base';
  const styles = WALL.map((id) => STYLES.find((x) => x.id === id)).filter((x) => !!x);
  const cards = [...SHOT_TECHNIQUES.filter((k) => SHOW_SHOT.includes(k.id)), ...FILM_TECHNIQUES.filter((k) => SHOW_FILM.includes(k.id))];
  return (
    <div className="h-full overflow-y-auto scroll-smooth">
      <header className="sticky top-0 z-30 border-b border-line/60 bg-bg/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1536px] items-center gap-5 px-5">
          <span className="flex items-center gap-2 text-base font-semibold"><img src="/logo.webp" alt="" className="h-7 w-7" />{name}</span>
          <nav className="ml-4 hidden items-center gap-5 text-sm text-dim md:flex">
            {([['works', TEXT.navWorks], ['how', TEXT.navHow], ['why', TEXT.navWhy], ['styles', TEXT.navStyles], ['credits', TEXT.navCredits]] as const).map(([id, x]) => (
              <button key={id} type="button" onClick={go(id)} className="hover:text-ink">{s(x)}</button>
            ))}
          </nav>
          <div className="flex-1" />
          <div className="hidden sm:block">{langs}</div>
{!signed && <button type="button" onClick={enter} className="text-sm text-dim hover:text-ink">{s(TEXT.signIn)}</button>}
          <button type="button" onClick={enter} className={cx('inline-flex h-9 items-center rounded-full px-4 text-sm font-semibold text-white hover:brightness-110', GRADIENT)}>{s(signed ? TEXT.workspace : TEXT.start)}</button>
        </div>
      </header>

      <section className="relative overflow-hidden">
        <div aria-hidden className="pointer-events-none absolute -top-40 left-1/2 h-[520px] w-[900px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,#6366f155,transparent)]" />
        <div aria-hidden className="pointer-events-none absolute top-24 -left-40 h-[420px] w-[520px] rounded-full bg-[radial-gradient(closest-side,#22d3ee26,transparent)]" />
        <div className="relative mx-auto grid max-w-[1536px] items-center gap-10 px-5 pt-16 pb-20 lg:grid-cols-[1fr_1.15fr] xl:gap-16">
          <div>
            <span className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line bg-card/60 px-3 text-xs text-dim"><Clapperboard size={13} />{s(TEXT.badge)}</span>
            <h1 className="mt-5 text-4xl leading-tight font-bold tracking-tight sm:text-5xl 2xl:text-6xl">
              {s(TEXT.h1a)}<br /><span className={cx('bg-clip-text text-transparent', GRADIENT)}>{s(TEXT.h1b)}</span>
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-dim 2xl:text-lg">{s(TEXT.lead)}</p>
            <PromptBox go={start} examples={examples} className="mt-8 max-w-xl" />
            <p className="mt-4 text-xs text-mute">{s(TEXT.oneLine)} <button type="button" onClick={go('how')} className="underline decoration-line underline-offset-4 hover:text-ink">{s(TEXT.see)}</button></p>
          </div>
          <div>
            <div className="overflow-hidden rounded-2xl border border-line bg-card shadow-2xl shadow-black/50">
              <div className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-xs text-dim">
                <span className="flex gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-line" /><i className="h-2.5 w-2.5 rounded-full bg-line" /><i className="h-2.5 w-2.5 rounded-full bg-line" /></span>
                <span className="ml-2 min-w-0 flex-1 truncate rounded-full bg-soft px-3 py-1 text-ink">“{s(TEXT.heroIdea)}”</span>
              </div>
              <Film film="/samples/penguin.mp4" poster="/samples/penguin.jpg" auto className="aspect-video" />
              <div className="grid grid-cols-4 gap-2 p-2">
                {['step-char-c1-design', 'step-scene-s1-main', 'step-shot-k1-board', 'step-shot-k2-board'].map((f) => <img key={f} src={`/samples/${f}.jpg`} alt="" className="aspect-video w-full rounded-lg bg-white object-contain" />)}
              </div>
            </div>
            <p className="mt-3 text-center text-xs text-mute">{s(TEXT.heroNote)}</p>
          </div>
        </div>
      </section>

      <section id="works" className="scroll-mt-16 border-y border-line bg-panel">
        <div className="mx-auto max-w-[1536px] px-5 py-16">
        <h2 className={title}>{s(TEXT.worksTitle)}</h2>
        <p className={lead}>{s(TEXT.worksLead)}</p>
        <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {works?.length
            ? works.slice(0, 8).map((k) => <li key={k.id}><WorkCard work={k} same={same} /></li>)
            : works && WORKS.map((k) => (
              <li key={k.film} className="overflow-hidden rounded-2xl border border-line bg-card">
                <Film film={k.film} poster={k.poster} className="aspect-video" />
                <p className="px-4 py-3 text-sm text-dim">“{s(k.idea)}”</p>
              </li>
            ))}
        </ul>
        </div>
      </section>

      <section id="how" className="mx-auto max-w-[1536px] scroll-mt-16 px-5 py-16">
        <h2 className={title}>{s(TEXT.howTitle)}</h2>
        <p className={lead}>{s(TEXT.howLead)}</p>
        <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {STEPS.map((k, i) => (
            <li key={i} className="overflow-hidden rounded-2xl border border-line bg-card">
              <div className="aspect-video bg-soft">
                {k.picture
                  ? <img src={k.picture} alt="" loading="lazy" className="h-full w-full bg-white object-contain" />
                  : (
                    <div className="flex h-full flex-col justify-center gap-2 px-6 text-xs text-dim">
                      <div className="text-sm font-semibold text-ink">“{s(TEXT.heroIdea)}”</div>
                      {[92, 78, 85, 60].map((n, j) => <i key={j} className="block h-2 rounded-full bg-line" style={{ width: n + '%' }} />)}
                    </div>
                  )}
              </div>
              <div className="flex gap-3 p-4">
                <span className={cx('flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white', GRADIENT)}>{i + 1}</span>
                <div><div className="font-medium">{s(k.name)}</div><p className="mt-1 text-sm leading-snug text-dim">{s(k.text)}</p></div>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section id="why" className="scroll-mt-16 border-y border-line bg-panel">
        <div className="mx-auto max-w-[1536px] px-5 py-16">
          <h2 className={title}>{s(TEXT.whyTitle)}</h2>
          <ul className="mt-10 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {WHY.map((k, i) => (
              <li key={i} className="flex gap-4 rounded-2xl border border-line bg-card p-5">
                <span className={cx('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white', GRADIENT)}>{k.icon}</span>
                <div><div className="font-medium">{s(k.name)}</div><p className="mt-1.5 text-sm leading-relaxed text-dim">{s(k.text)}</p></div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section id="styles" className="mx-auto max-w-[1536px] scroll-mt-16 px-5 py-16">
        <h2 className={title}>{s(TEXT.stylesTitle, { n: STYLES.length })}</h2>
        <p className={lead}>{s(TEXT.stylesLead)}</p>
        <ul className="mt-10 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {styles.map((x) => (
            <li key={x.id} className="relative overflow-hidden rounded-xl border border-line">
              <img src={`/styles/${x.id}.jpg`} alt="" loading="lazy" className="aspect-[4/3] w-full bg-soft object-cover" />
              <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/80 to-transparent px-2 pt-5 pb-1.5 text-xs font-medium text-white">{x[lang]}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="border-y border-line bg-panel">
        <div className="mx-auto max-w-[1536px] px-5 py-16">
          <h2 className={title}>{s(TEXT.techTitle)}</h2>
          <p className={lead}>{s(TEXT.techLead, { n: SHOT_TECHNIQUES.length + FILM_TECHNIQUES.length })}</p>
          <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {cards.map((k) => (
              <li key={k.id} className="overflow-hidden rounded-2xl border border-line bg-card">
                <img src={`/techniques/${k.id}.jpg`} alt="" loading="lazy" className="aspect-video w-full bg-soft object-cover" />
                <div className="p-4">
                  <div className="font-medium">{k.name[lang]}</div>
                  <p className="mt-1 text-sm leading-snug text-dim">{k.does[lang]}</p>
                  <p className="mt-1.5 text-xs leading-snug text-mute">{s(TEXT.when)}{k.when[lang]}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section id="credits" className="scroll-mt-16 border-y border-line bg-panel">
        <div className="mx-auto max-w-[1536px] px-5 py-16">
          <h2 className={title}>{s(TEXT.creditsTitle)}</h2>
          <p className={lead}>{s(TEXT.creditsLead)}</p>
          <ul className="mt-10 grid gap-4 md:grid-cols-3">
            {([[TEXT.credits1, TEXT.credits1d], [TEXT.credits2, TEXT.credits2d], [TEXT.credits3, TEXT.credits3d]] as const).map(([a, b], i) => (
              <li key={i} className="rounded-2xl border border-line bg-card p-5">
                <Coins size={18} className="text-pri" />
                <div className="mt-3 font-medium">{s(a)}</div>
                <p className="mt-1.5 text-sm leading-relaxed text-dim">{s(b)}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="relative overflow-hidden">
        <div aria-hidden className="pointer-events-none absolute inset-x-0 -bottom-40 mx-auto h-[420px] w-[820px] rounded-full bg-[radial-gradient(closest-side,#818cf840,transparent)]" />
        <div className="relative mx-auto max-w-3xl px-5 py-20 text-center">
          <h2 className="text-3xl font-bold tracking-tight">{s(TEXT.endTitle)}</h2>
          <p className="mt-3 text-dim">{s(TEXT.endLead)}</p>
          <PromptBox go={start} examples={[]} className="mx-auto mt-7 max-w-xl text-left" />
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1536px] flex-wrap items-center gap-x-6 gap-y-3 px-5 py-6 text-xs text-mute">
          <span className="flex items-center gap-2 text-sm font-semibold text-dim"><img src="/logo.webp" alt="" className="h-5 w-5" />{name}</span>
          <span>{s(TEXT.foot)}</span>
          <div className="flex-1" />
          <span>{s(TEXT.terms)}</span>
          <span>{s(TEXT.privacy)}</span>
          <div className="sm:hidden">{langs}</div>
        </div>
      </footer>
    </div>
  );
}
