// The Bun text loader embeds the compiler contract in packaged servers.
declare module '*/package.blood' {
  const manifest: string;
  export default manifest;
}
