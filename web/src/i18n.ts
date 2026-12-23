// Three interface languages in one small table. A page names a text by its key: t('new.start').
// Values written {name} are filled in by the caller.

import { useSyncExternalStore } from 'react';

export type Lang = 'ja' | 'zh' | 'en';
export const LANGS: { id: Lang; label: string }[] = [{ id: 'ja', label: '日本語' }, { id: 'zh', label: '中文' }, { id: 'en', label: 'English' }];

const TEXTS = {
  'app.name': { ja: 'Video', zh: 'Video', en: 'Video' },
  'app.signIn': { ja: 'ログイン', zh: '登录', en: 'Sign in' },
  'app.signOut': { ja: 'ログアウト', zh: '退出', en: 'Sign out' },
  'app.email': { ja: 'メールアドレス', zh: '邮箱', en: 'E-mail' },
  'app.devOnly': { ja: '開発用ログイン（メールだけで入れます）', zh: '开发用登录（只填邮箱即可）', en: 'Development sign-in (e-mail only)' },
  'app.password': { ja: 'パスワード', zh: '密码', en: 'Password' },
  'app.signInHint': { ja: 'SpareNets のアカウントでログインします。', zh: '用 SpareNets 的账号登录。', en: 'Sign in with your SpareNets account.' },
  'app.devTitle': { ja: '開発用', zh: '开发用', en: 'Development' },
  'app.enterBoth': { ja: 'メールアドレスとパスワードを入力してください。', zh: '请填写邮箱和密码。', en: 'Enter your e-mail and password.' },
  'app.wrongSignIn': { ja: 'メールアドレスかパスワードが違います。', zh: '邮箱或密码不对。', en: 'The e-mail or password is wrong.' },
  'app.noAccountService': { ja: 'アカウントのサービスに接続できません。', zh: '连不上账号服务。', en: 'The account service cannot be reached.' },
  'app.credits': { ja: 'クレジット', zh: '点数', en: 'Credits' },
  'app.held': { ja: '確保中 {n}', zh: '冻结中 {n}', en: '{n} set aside' },
  'app.testCredits': { ja: 'テスト用に 1,000 追加', zh: '加 1,000 测试点数', en: 'Add 1,000 test credits' },
  'app.back': { ja: 'プロジェクト一覧', zh: '项目列表', en: 'All projects' },

  'list.title': { ja: 'プロジェクト', zh: '项目', en: 'Projects' },
  'list.empty': { ja: 'まだプロジェクトがありません。', zh: '还没有项目。', en: 'No projects yet.' },
  'list.progress': { ja: '{done} / {all} 確定', zh: '已确认 {done} / {all}', en: '{done} of {all} confirmed' },
  'new.title': { ja: '新しい動画', zh: '新视频', en: 'New film' },
  'new.idea': { ja: 'どんな動画を作りますか', zh: '想做什么样的视频', en: 'What is the film about?' },
  'new.style': { ja: 'スタイル（例：水彩、3Dアニメ）', zh: '风格（例如：水彩、3D 动画）', en: 'Style (for example watercolour, 3D animation)' },
  'new.seconds': { ja: '長さ（秒）', zh: '时长（秒）', en: 'Length (seconds)' },
  'new.aspect': { ja: '画面比率', zh: '画幅', en: 'Aspect' },
  'new.start': { ja: '作成', zh: '创建', en: 'Create' },

  'step.script': { ja: '脚本', zh: '脚本', en: 'Script' },
  'step.characters': { ja: 'キャラクター', zh: '角色', en: 'Characters' },
  'step.scenes': { ja: 'シーン', zh: '场景', en: 'Scenes' },
  'step.storyboard': { ja: '絵コンテ', zh: '分镜', en: 'Storyboard' },
  'step.videos': { ja: 'カット動画', zh: '镜头视频', en: 'Shot clips' },
  'step.sound': { ja: '音楽', zh: '音乐', en: 'Music' },
  'step.final': { ja: '完成動画', zh: '成品', en: 'Final film' },

  'kind.script': { ja: '脚本', zh: '脚本', en: 'Script' },
  'kind.character_design': { ja: '{title}・デザイン', zh: '{title}・定稿图', en: '{title} · design' },
  'kind.character_turn': { ja: '{title}・三面図', zh: '{title}・三视图', en: '{title} · three views' },
  'kind.character_faces': { ja: '{title}・表情シート', zh: '{title}・表情表', en: '{title} · expressions' },
  'kind.scene_main': { ja: '{title}・メイン', zh: '{title}・主图', en: '{title} · main view' },
  'kind.scene_views': { ja: '{title}・マルチビュー', zh: '{title}・多视角', en: '{title} · other angles' },
  'kind.board': { ja: '絵コンテ {title}', zh: '分镜 {title}', en: 'Frame {title}' },
  'kind.shot': { ja: 'カット {title}', zh: '镜头 {title}', en: 'Shot {title}' },
  'kind.music': { ja: 'BGM', zh: '背景音乐', en: 'Music' },
  'kind.final': { ja: '完成動画', zh: '成品', en: 'Final film' },

  'status.waiting': { ja: '前の工程待ち', zh: '等待上游', en: 'Waiting' },
  'status.ready': { ja: '生成できます', zh: '可以生成', en: 'Ready' },
  'status.queued': { ja: '順番待ち', zh: '排队中', en: 'Queued' },
  'status.running': { ja: '生成中', zh: '生成中', en: 'Working' },
  'status.review': { ja: '確認待ち', zh: '待确认', en: 'To confirm' },
  'status.confirmed': { ja: '確定', zh: '已确认', en: 'Confirmed' },
  'status.failed': { ja: '失敗', zh: '失败', en: 'Failed' },
  'status.stale': { ja: '元が変わりました', zh: '已过期', en: 'Out of date' },

  'node.make': { ja: '生成（{n}）', zh: '生成（{n} 点）', en: 'Make ({n})' },
  'node.again': { ja: '作り直す（{n}）', zh: '重做（{n} 点）', en: 'Make again ({n})' },
  'node.confirm': { ja: '確定', zh: '确认', en: 'Confirm' },
  'node.keep': { ja: 'このまま使う', zh: '保留这一版', en: 'Keep as it is' },
  'node.history': { ja: '履歴 {n}', zh: '历史 {n}', en: 'History {n}' },
  'node.note': { ja: '変えたい点（任意）', zh: '想改的地方（可不填）', en: 'What should change (optional)' },
  'node.version': { ja: '第 {n} 版・{cost} クレジット', zh: '第 {n} 版・{cost} 点', en: 'Version {n} · {cost} credits' },
  'node.use': { ja: 'この版に戻す', zh: '用这一版', en: 'Use this version' },
  'node.current': { ja: '使用中', zh: '当前', en: 'In use' },
  'node.staleHint': { ja: '元になった素材が変わりました。作り直すか、このまま使うかを選べます。', zh: '它依据的上游内容变了。可以重做，也可以保留这一版。', en: 'What this was made from has changed. Make it again or keep it.' },
  'node.close': { ja: '閉じる', zh: '关闭', en: 'Close' },
  'node.shotLine': { ja: '{n}. {seconds}秒・{scene}', zh: '{n}. {seconds} 秒・{scene}', en: '{n}. {seconds}s · {scene}' },

  'view.canvas': { ja: 'キャンバス', zh: '画布', en: 'Canvas' },
  'view.list': { ja: 'リスト', zh: '列表', en: 'List' },
  'canvas.tidy': { ja: '自動で並べ直す', zh: '自动排列', en: 'Tidy up' },
  'canvas.shots': { ja: '{n} カット・{seconds} 秒', zh: '{n} 个镜头・{seconds} 秒', en: '{n} shots, {seconds} s' },
  'canvas.open': { ja: 'クリックで詳細', zh: '点击查看', en: 'Click for details' },
  'stage.ready': { ja: '「{step}」を {count} 件生成できます。{cost} クレジットかかります。', zh: '「{step}」有 {count} 项可以生成，需要 {cost} 点。', en: '{count} to make in "{step}". This costs {cost} credits.' },
  'stage.working': { ja: '「{step}」を生成中です（{count} 件）。', zh: '「{step}」正在生成（{count} 项）。', en: 'Working on "{step}" ({count}).' },
  'stage.review': { ja: '「{step}」の {count} 件を確認してください。', zh: '请确认「{step}」的 {count} 项。', en: 'Please look at {count} in "{step}".' },
  'stage.waiting': { ja: '「{step}」は下の項目の対応待ちです。', zh: '「{step}」在等下面的项目处理。', en: '"{step}" is waiting for the items below.' },
  'stage.done': { ja: 'すべて確定しました。', zh: '全部确认完了。', en: 'Everything is confirmed.' },
  'stage.run': { ja: 'まとめて生成', zh: '全部生成', en: 'Make them' },
  'stage.confirm': { ja: 'まとめて確定', zh: '全部确认', en: 'Confirm all' },

  'msg.created': { ja: 'プロジェクトを作成しました。', zh: '项目已创建。', en: 'Project created.' },
  'msg.step_started': { ja: '「{step}」{count} 件の生成を始めました（{cost} クレジット確保）。', zh: '开始生成「{step}」{count} 项（冻结 {cost} 点）。', en: 'Started {count} in "{step}" ({cost} credits set aside).' },
  'msg.step_idle': { ja: '「{step}」の生成が終わりました。', zh: '「{step}」生成结束。', en: '"{step}" has finished.' },
  'msg.step_confirmed': { ja: '「{step}」{count} 件を確定しました。', zh: '已确认「{step}」{count} 项。', en: 'Confirmed {count} in "{step}".' },
  'msg.node_failed': { ja: '生成に失敗しました：{error}。クレジットは戻しました。', zh: '生成失败：{error}。点数已退回。', en: 'Failed: {error}. The credits were returned.' },
  'msg.chat': { ja: '{text}', zh: '{text}', en: '{text}' },
  'msg.chat_failed': { ja: 'うまく読み取れませんでした（{error}）。もう一度お試しください。', zh: '没有理解成功（{error}），请再说一次。', en: 'That could not be worked out ({error}). Please try again.' },
  'chat.placeholder': { ja: '変えたいことを書いてください。例：ねこのスカーフを赤に', zh: '写下想改的地方，例如：把猫的围巾改成红色', en: 'Say what should change, e.g. make the scarf red' },
  'chat.send': { ja: '送信', zh: '发送', en: 'Send' },
  'chat.thinking': { ja: '考えています…', zh: '正在考虑…', en: 'Thinking…' },
  'chat.apply': { ja: 'この内容で作り直す（{cost} クレジット）', zh: '按这个重做（{cost} 点）', en: 'Make these again ({cost})' },
  'chat.dismiss': { ja: 'やめる', zh: '不做', en: 'Not now' },
  'chat.applied': { ja: '実行しました', zh: '已执行', en: 'Applied' },
  'chat.dismissed': { ja: '見送りました', zh: '已放弃', en: 'Put aside' },
  'chat.cannot': { ja: '今は作り直せません', zh: '现在不能重做', en: 'Cannot be made again now' },
  'err.bad_text': { ja: '2 文字以上で入力してください。', zh: '请至少写 2 个字。', en: 'Please write a few words.' },
  'err.plan_closed': { ja: 'この提案はすでに処理済みです。', zh: '这个方案已经处理过了。', en: 'This proposal is already settled.' },
  'err.no_planner': { ja: 'このサーバーでは会話での修正は使えません。', zh: '这台服务器不能用对话修改。', en: 'Chat edits are not available on this server.' },
  'msg.note': { ja: '修正の指示：{note}', zh: '修改要求：{note}', en: 'Change asked for: {note}' },

  'err.no_credit': { ja: 'クレジットが足りません。', zh: '点数不够。', en: 'Not enough credits.' },
  'err.not_ready': { ja: '前の工程がまだ確定していません。', zh: '上游还没有确认。', en: 'What it needs is not confirmed yet.' },
  'err.busy': { ja: '生成中です。終わるまでお待ちください。', zh: '正在生成，请等它结束。', en: 'It is being made. Please wait.' },
  'err.bad_idea': { ja: '内容を 2 文字以上で入力してください。', zh: '请填写至少 2 个字的内容。', en: 'Please describe the film in a few words.' },
  'err.bad_seconds': { ja: '長さは 5〜180 秒で指定してください。', zh: '时长请填 5 到 180 秒。', en: 'The length must be 5 to 180 seconds.' },
  'err.sign_in': { ja: 'ログインしてください。', zh: '请先登录。', en: 'Please sign in.' },
  'err.bad_token': { ja: 'ログインできませんでした。もう一度お試しください。', zh: '登录没有成功，请再试一次。', en: 'Sign-in did not work. Please try again.' },
  'err.no_accounts': { ja: 'このサーバーではアカウントのログインが設定されていません。', zh: '这台服务器没有配置账号登录。', en: 'Account sign-in is not set up on this server.' },
  'err.offline': { ja: 'サーバーに接続できません。', zh: '连不上服务器。', en: 'The server cannot be reached.' },
  'err.other': { ja: 'うまくいきませんでした（{code}）。', zh: '没有成功（{code}）。', en: 'That did not work ({code}).' },
} as const;

export type Key = keyof typeof TEXTS;

const STORE = 'vd-lang';
const first = (): Lang => {
  const saved = localStorage.getItem(STORE);
  if (saved === 'ja' || saved === 'zh' || saved === 'en') return saved;
  return navigator.language.startsWith('zh') ? 'zh' : navigator.language.startsWith('en') ? 'en' : 'ja';
};
let lang: Lang = first();
const listeners = new Set<() => void>();

export function setLang(l: Lang) {
  lang = l;
  localStorage.setItem(STORE, l);
  document.documentElement.lang = l;
  listeners.forEach((f) => f());
}

export type T = (key: Key, vars?: Record<string, string | number>) => string;

export function useT(): { t: T; lang: Lang; has: (key: string) => key is Key } {
  const l = useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => lang);
  const t: T = (key, vars) => {
    const text: string = TEXTS[key][l];
    return vars ? text.replace(/\{(\w+)\}/g, (all, name: string) => (name in vars ? String(vars[name]) : all)) : text;
  };
  return { t, lang: l, has: (key): key is Key => key in TEXTS };
}
