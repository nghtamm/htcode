// stdout carries protocol lines only: anything that prints with console.log goes to stderr.
// Imported first by server/main.ts, so it runs before any other module's top-level code.
console.log = console.error;
console.info = console.error;
console.debug = console.error;
