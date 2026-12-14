import { createServer } from "node:http";
import { resolve } from "node:path";
import { env, pipeline } from "@huggingface/transformers";

const host = process.env.DTT_EMBEDDING_HOST?.trim() || "127.0.0.1";
const port = Number(process.env.EMBEDDING_PORT || "11435");
const modelId = process.env.DTT_EMBEDDING_MODEL_ID?.trim() || "onnx-community/all-MiniLM-L6-v2-ONNX";
const modelName = process.env.EMBEDDING_MODEL_NAME?.trim() || "minilm-384:latest";
env.cacheDir = process.env.DTT_EMBEDDING_CACHE?.trim() || resolve(process.cwd(), "runtime", "models", "huggingface");

let extractorPromise;
function extractor() {
  if (!extractorPromise) extractorPromise = pipeline("feature-extraction", modelId);
  return extractorPromise;
}

async function embed(texts) {
  const x = await extractor();
  const out = await x(texts, { pooling: "mean", normalize: true });
  return out.tolist();
}

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body), "cache-control": "no-store" });
  res.end(body);
}

async function body(req) {
  const chunks=[]; let bytes=0;
  for await (const c of req) { bytes+=c.length; if(bytes>2_000_000) throw new Error("REQUEST_TOO_LARGE"); chunks.push(c); }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

const server=createServer(async(req,res)=>{
  try {
    if(req.method==="GET" && req.url==="/api/version") return json(res,200,{version:"minilm-1.0"});
    if(req.method==="GET" && req.url==="/api/tags") return json(res,200,{models:[{name:modelName,model:modelName,size:0,digest:"dtt-minilm-384",details:{family:"minilm",parameter_size:"22M",quantization_level:"fp32"}}]});
    if(req.method==="GET" && req.url==="/") { const t="Ollama is running"; res.writeHead(200,{"content-type":"text/plain","content-length":Buffer.byteLength(t)}); return res.end(t); }
    if(req.method==="POST" && req.url==="/api/show") return json(res,200,{details:{family:"minilm",parameter_size:"22M",quantization_level:"fp32"},model_info:{"general.embedding_length":384}});
    if(req.method==="POST" && req.url==="/api/embed") {
      const b=await body(req); const input=Array.isArray(b.input)?b.input:[b.input??""]; const rows=await embed(input.map(String));
      return json(res,200,{model:b.model||modelName,embeddings:rows,total_duration:1,load_duration:0,prompt_eval_count:input.length});
    }
    if(req.method==="POST" && req.url==="/api/embeddings") {
      const b=await body(req); const rows=await embed([String(b.prompt??"")]); return json(res,200,{embedding:rows[0]});
    }
    if(req.method==="POST" && req.url==="/api/pull") return json(res,200,{status:"success"});
    return json(res,404,{error:"not found"});
  } catch(error) { return json(res,500,{error:error instanceof Error?error.message:"embedding failed"}); }
});
server.listen(port,host,()=>console.log(`[DTT Embedding] http://${host}:${port} model=${modelName} cache=${env.cacheDir}`));
for (const sig of ["SIGINT","SIGTERM"]) process.on(sig,()=>server.close(()=>process.exit(0)));
