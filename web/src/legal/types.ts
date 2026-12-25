// The legal pages as plain data: a heading and paragraphs per article. "{name}" stands for the service's name.
// The Japanese text is the original; the others are translations for reading.

export interface LegalDoc { title: string; intro: string[]; sections: { h: string; p: string[] }[]; foot: string[] }
export type LegalLang = 'ja' | 'zh' | 'en';
