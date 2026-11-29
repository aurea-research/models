import { join } from "node:path";

const root = join(import.meta.dir, "..");
const paths = new Set(["/models/index.html", "/models/site.css", "/brand/tokens.css", "/brand/fonts.css"]);
for await (const path of new Bun.Glob("{logos,models,campaigns,fonts}/*.{svg,png,woff2,ttf}").scan(join(root, "brand/assets"))) {
  paths.add("/brand/assets/" + path);
}
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: process.env.PORT ?? 3000,
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/" || pathname === "/models") return Response.redirect(new URL("/models/", request.url), 302);
    const path = pathname === "/models/" ? "/models/index.html" : pathname;
    return paths.has(path) ? new Response(Bun.file(join(root, path))) : new Response("Not found", { status: 404 });
  },
});
console.log(new URL("/models/", server.url).href);
