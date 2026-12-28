# 文章編輯後台（article_api_server.js）的映像。公開網頁由 GitHub Pages 發布，不在這裡。
# 在 repo 根目錄跑：docker build -f deploy/editor.Dockerfile .
# 放在 deploy/ 而不是根目錄：根目錄有 Dockerfile 的話，現在的主機會改用它打包。文章不放進映像，執行時掛進來。
FROM node:22.23.3-bookworm-slim@sha256:bbf39cb344bb33c1f2eedb3b45b4a890eecfbac91a4f7bac020a95d4e4ea147e
WORKDIR /app
COPY package.json package-lock.json ./
# 伺服器只用到這五個套件；版本仍照 package-lock.json。
RUN node -e 'const fs=require("fs"),p=require("./package.json"),need=["cors","dotenv","express","gray-matter","oauth"];p.dependencies=Object.fromEntries(need.map(n=>{if(!p.dependencies[n])throw Error("missing "+n);return[n,p.dependencies[n]]}));delete p.devDependencies;delete p.scripts;fs.writeFileSync("package.json",JSON.stringify(p))' \
 && npm install --omit=dev --ignore-scripts --no-audit --no-fund \
 && npm cache clean --force
COPY article_api_server.js admin_auth.js ./
RUN mkdir -p src/content/posts && chown -R node:node src
ENV NODE_ENV=production MALLOC_ARENA_MAX=2 PORT=3456
USER node
EXPOSE 3456
# 密碼一定要由執行環境給，沒給就不啟動。
CMD ["sh", "-c", ": \"${AUTH_PASSWORD:?AUTH_PASSWORD is not set}\"; exec node article_api_server.js"]
