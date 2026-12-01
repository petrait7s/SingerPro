#!/bin/bash
# Builds demo/singer-pro-preview.html: the real UI plus the sample-data backend, as one offline file.
set -e
cd "$(dirname "$0")/.."
OUT=$(mktemp -d)
# The preview signs in as an Owner holding every permission in the Rust catalogue.
python3 - <<'PY'
import re,json
s=open("crates/core/src/authz.rs").read()
a=s.index("CATALOGUE")
perms=[{"key":k,"category":c,"description":d} for k,c,d in re.findall(r'\bp[0-9]?\(\s*"([a-z_.]+)",\s*"([^"]+)",\s*"([^"]+)"',s[a:],re.S)]
open("src/demo/perms.json","w").write(json.dumps(perms,ensure_ascii=False))
PY
VITE_DEMO=1 npx vite build --outDir "$OUT" --emptyOutDir >/dev/null
python3 - "$OUT" <<'PY'
import re,base64,os,sys
d=sys.argv[1]
h=open(d+"/index.html").read()
css_m=re.search(r'<link rel="stylesheet"[^>]*href="/?(assets/[^"]+\.css)"[^>]*>',h)
js_m=re.search(r'<script type="module"[^>]*src="/?(assets/[^"]+\.js)"[^>]*></script>',h)
b64=lambda p:base64.b64encode(open(p,"rb").read()).decode()
css=open(d+"/"+css_m.group(1)).read()
css=re.sub(r'url\(([^)]*?\.woff2)\)',lambda m:"url(data:font/woff2;base64,"+b64(d+"/assets/"+os.path.basename(m.group(1)))+")",css)
css=re.sub(r'url\([^)]*?\.woff\)','url()',css)
js=open(d+"/"+js_m.group(1)).read()
js=js.replace('"/petra-mark.png"','"data:image/png;base64,'+b64(d+"/petra-mark.png")+'"').replace("</script","<\\/script")
h=h.replace(css_m.group(0),"<style>"+css+"</style>").replace(js_m.group(0),"")
h=re.sub(r'<link rel="icon"[^>]*>','',h).replace("</body>",'<script type="module">'+js+"</script></body>")
open("demo/singer-pro-preview.html","w").write(h)
PY
