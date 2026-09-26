declare module 'tesseract.js' {
  export function recognize(image: string, lang?: string): Promise<{
    data: {
      text: string;
      confidence: number;
      words: any[];
      lines: any[];
    };
  }>;
}
