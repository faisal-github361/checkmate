declare module "*.css";
declare module "*.wasm" {
  const url: string;
  export default url;
}
declare module "stockfish/src/stockfish.js" {
  const url: string;
  export default url;
}
