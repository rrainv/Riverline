/** Vite hands over a data file as plain text, to be parsed when it is first needed. */
declare module '*.json?raw' {
  const text: string;
  export default text;
}
