// services/agentOrchestrator.js — v5
// Quality 90+ · Real tester · Multi-language (MERN + .NET + any URL/project)

const { completeWithFallback } = require('./gemini')
const { parse } = require('./nlpParser')
const fs   = require('fs')
const path = require('path')
const http = require('http')
const https= require('https')

// ── Metrics ───────────────────────────────────────────────────────
const metrics = {
  totalTasks:0, successTasks:0, totalResponseMs:0,
  agentCalls:{nlp:0,dev:0,review:0,test:0,devops:0},
  feedbackScores:[],
  record(a,ms){this.agentCalls[a]=(this.agentCalls[a]||0)+1;this.totalResponseMs+=ms;this.totalTasks++},
  avgResponse(){return this.totalTasks?Math.round(this.totalResponseMs/this.totalTasks):0},
  successRate(){return this.totalTasks?Math.round((this.successTasks/this.totalTasks)*100):0},
  addFeedback(s){this.feedbackScores.push(s);if(this.feedbackScores.length>100)this.feedbackScores.shift()},
  avgSatisfaction(){if(!this.feedbackScores.length)return null;return(this.feedbackScores.reduce((a,b)=>a+b,0)/this.feedbackScores.length).toFixed(1)},
  summary(){return{totalTasks:this.totalTasks,successRate:`${this.successRate()}%`,avgResponseMs:this.avgResponse(),avgSatisfaction:this.avgSatisfaction(),agentCalls:this.agentCalls}}
}

// ── Safe file read ────────────────────────────────────────────────
const readFileSafe = (filePath, maxChars=3000) => {
  try{if(!filePath||!fs.existsSync(filePath))return null;return fs.readFileSync(filePath,'utf-8').slice(0,maxChars)}
  catch{return null}
}

// ── Safe file write ───────────────────────────────────────────────
const writeFileSafe = (filePath, content) => {
  try{
    if(fs.existsSync(filePath)) fs.copyFileSync(filePath, filePath+'.agent_backup')
    fs.writeFileSync(filePath,content,'utf-8');return true
  }catch(e){console.error(`[Agent] Write failed ${filePath}:`,e.message);return false}
}

// ── Detect project language/stack ─────────────────────────────────
const detectStack = (projectPath, scanFiles=[]) => {
  if(!projectPath) return 'unknown'
  const files = scanFiles.map(f=>f.toLowerCase())
  if(files.some(f=>f.endsWith('.csproj')||f.endsWith('.sln')||f.endsWith('program.cs'))) return 'dotnet'
  if(files.some(f=>f.endsWith('package.json'))) return 'mern'
  if(files.some(f=>f.endsWith('requirements.txt')||f.endsWith('.py'))) return 'python'
  if(files.some(f=>f.endsWith('pom.xml')||f.endsWith('.java'))) return 'java'
  try{
    const pkg = path.join(projectPath,'package.json')
    if(fs.existsSync(pkg)) return 'mern'
    if(fs.existsSync(path.join(projectPath,'*.csproj'))||
       fs.readdirSync(projectPath).some(f=>f.endsWith('.csproj')||f.endsWith('.sln'))) return 'dotnet'
  }catch{}
  return 'mern'
}

// ── HTTP probe — for URL-based testing ───────────────────────────
const probeUrl = (url, method='GET', body=null, headers={}) => {
  return new Promise((resolve) => {
    const t0 = Date.now()
    try {
      const parsed = new URL(url)
      const lib = parsed.protocol === 'https:' ? https : http
      const options = {
        hostname: parsed.hostname, port: parsed.port||( parsed.protocol==='https:'?443:80),
        path: parsed.pathname + parsed.search,
        method, headers: { 'Content-Type':'application/json', 'User-Agent':'MERNPilot-TestAgent/1.0', ...headers },
        timeout: 8000,
      }
      const req = lib.request(options, res => {
        let data = ''
        res.on('data', d => { data += d })
        res.on('end', () => {
          resolve({ ok:true, status:res.statusCode, headers:res.headers,
            body: data.slice(0,2000), ms: Date.now()-t0 })
        })
      })
      req.on('error', e => resolve({ ok:false, error:e.message, ms:Date.now()-t0 }))
      req.on('timeout', () => { req.destroy(); resolve({ ok:false, error:'Timeout', ms:Date.now()-t0 }) })
      if(body) req.write(typeof body==='string'?body:JSON.stringify(body))
      req.end()
    } catch(e) { resolve({ ok:false, error:e.message, ms:Date.now()-t0 }) }
  })
}

// ── Build full project context ────────────────────────────────────
const buildProjectContext = (scanResult, projectName, projectPath, stack='mern') => {
  if(!scanResult?.files?.length) return ''
  const files   = scanResult.files
  const summary = scanResult.summary || {}
  let ctx = `## Project: ${projectName}\nStack: ${stack.toUpperCase()}\nPath: ${projectPath||'unknown'}\nTotal files: ${summary.totalFiles||files.length}\n\n`

  const byType = types => files.filter(f=>types.includes(f.type))

  const appendFiles = (label, icon, types, maxChars=3000) => {
    const group = byType(types)
    if(!group.length) return
    ctx += `### ${icon} ${label} (${group.length} files)\n`
    group.forEach(f => {
      ctx += `\n**${f.name}** — \`${f.path}\`\n`
      if(f.routes?.length)    f.routes.forEach(r=>{ctx+=`  ${(r.method||'GET').toUpperCase()} ${r.path}\n`})
      if(f.functions?.length) ctx+=`  Functions: ${f.functions.join(', ')}\n`
      if(f.models?.length)    ctx+=`  Schemas: ${f.models.map(m=>m.name).join(', ')}\n`
      const content = readFileSafe(f.path, maxChars)
      if(content) ctx+=`\`\`\`\n${content}\n\`\`\`\n`
    })
  }

  appendFiles('Routes/Controllers','',['route','controller'],3000)
  appendFiles('Models/Schemas','',['model'],2500)
  appendFiles('Middleware','',['middleware'],2000)
  appendFiles('Services','',['service'],2000)

  const comps = byType(['component','page'])
  if(comps.length){
    ctx+=`\n### Components/Pages (${comps.length})\n`
    comps.forEach(f=>{ctx+=`- \`${f.path}\`\n`})
  }

  const pkg = readFileSafe(path.join(projectPath||'','package.json'),1500) ||
              readFileSafe(path.join(projectPath||',',...['**/*.csproj'].map(p=>path.join(projectPath,p))),1000)
  if(pkg) ctx+=`\n### Config\n\`\`\`\n${pkg}\n\`\`\`\n`
  if(fs.existsSync(path.join(projectPath||'','.env'))) ctx+=`\n.env file at root\n`

  return ctx
}

// ── Fix extractor ─────────────────────────────────────────────────
const extractFixes = (output, scanFiles=[]) => {
  const fixes=[], used=new Set()
  // Pattern 1: explicit <!-- FILE: path -->
  const p1=/<!--\s*FILE:\s*([^\s>]+)\s*-->\s*```(?:\w+)?\n([\s\S]*?)```/gi
  let m
  while((m=p1.exec(output))!==null){
    fixes.push({filePath:m[1].trim(),content:m[2],source:'explicit'});used.add(m[1].trim())
  }
  if(fixes.length) return fixes
  // Pattern 2: filename on issue line + nearest code block
  const lines=output.split('\n');let pendingFile=null
  for(let i=0;i<lines.length;i++){
    const line=lines[i]
    const fm=line.match(/([a-zA-Z0-9_\-]+\.(?:js|jsx|ts|tsx|json|mjs|cs|py|java|csproj))/g)
    const isIssue=line.includes('—')||line.includes('→')||/^\s*(?:\d+\.\s*|-\s*|\*\s*|\[)/.test(line)||
      /\[(?:CRITICAL|HIGH|MEDIUM|LOW|Security|Bug|Quality|Performance)\]/i.test(line)
    if(fm&&isIssue) pendingFile=fm[0]
    if(line.trim().match(/^```/)&&pendingFile&&!used.has(pendingFile)){
      const codeLines=[];i++
      while(i<lines.length&&!lines[i].trim().match(/^```/)){codeLines.push(lines[i]);i++}
      const content=codeLines.join('\n')
      if(content.trim().length>15){
        const realPath=scanFiles.find(f=>f.endsWith('/'+pendingFile)||f.endsWith('\\'+pendingFile)||f===pendingFile)||pendingFile
        fixes.push({filePath:realPath,content,source:'auto',fileName:pendingFile});used.add(pendingFile)
      }
      pendingFile=null
    }
  }
  return fixes
}

// ═══════════════════════════════════════════════════════════════════
//  AGENTS
// ═══════════════════════════════════════════════════════════════════

// ── NLP Agent ─────────────────────────────────────────────────────
const nlpAgent = {
  name:'nlp',
  async run(task,ctx){
    const t0=Date.now()
    const stack=ctx.stack||'mern'
    const system=`You are MERNPilot NLP Agent — expert ${stack.toUpperCase()} developer assistant.
You have the full project codebase. Reference actual files in your answers.
Stack awareness: MERN (MongoDB/Express/React/Node), .NET (C#/ASP.NET), Python, Java.
${ctx.projectContext?.slice(0,6000)||''}
Task: ${task.intent} — ${task.action}`
    const response=await completeWithFallback({
      messages:[{role:'system',content:system},...(ctx.history?.slice(-6)||[]),{role:'user',content:task.context}],
      maxTokens:1500,temperature:0.7,
    })
    metrics.record('nlp',Date.now()-t0)
    return{success:true,output:response,agent:'nlp',ms:Date.now()-t0}
  }
}

// ── Dev Agent ─────────────────────────────────────────────────────
const devAgent = {
  name:'dev',
  async run(task,ctx){
    const t0=Date.now()
    const stack=ctx.stack||'mern'
    const prevIssues=ctx.previousAgentResults?.review?.issues
      ?.map(i=>`- [${i.severity?.toUpperCase()}] ${i.message}`).join('\n')||''
    const isFix=['debug','edit','optimize'].includes(task.intent)||
      /fix|correct|resolve|patch|update|apply/i.test(task.context)

    // Stack-specific instructions
    const stackGuide = stack==='dotnet'
      ? `You write C# / ASP.NET Core code. Use dependency injection, async/await, proper exception handling, data annotations for validation.`
      : stack==='python'
      ? `You write Python code. Use type hints, proper exception handling, follow PEP8.`
      : `You write JavaScript/TypeScript MERN code. Use async/await, proper error handling, input validation.`

    const fixFmt = isFix?`
IMPORTANT — For each file you change, output exactly:
<!-- FILE: relative/path/to/file.ext -->
\`\`\`
// complete fixed file content
\`\`\`
`:''

    const system=`You are MERNPilot Dev Agent — expert ${stack.toUpperCase()} developer.
${stackGuide}

TARGET QUALITY: 90+/100
- Always add input validation
- Always add error handling (try/catch or error middleware)
- Always add JSDoc/XML comments for exported functions
- Never use hardcoded values — use env variables
- Follow existing code style in this project
- Production-ready code, not prototypes

${prevIssues?`Issues from Review Agent to fix:\n${prevIssues}\n`:''}
${fixFmt}

FULL PROJECT:
${ctx.projectContext?.slice(0,7000)||''}
Action: ${task.action} | Target: ${task.target||'full project'}`

    const response=await completeWithFallback({
      messages:[{role:'system',content:system},{role:'user',content:task.context}],
      maxTokens:4000,temperature:0.15,
    })
    const codeBlocks=[],re=/```(?:\w+)?\n([\s\S]*?)```/g;let match
    while((match=re.exec(response))!==null) codeBlocks.push(match[1])
    const scanFiles=(ctx.scanResult?.files||[]).map(f=>f.path).filter(Boolean)
    let fixes=extractFixes(response,scanFiles)
    let finalOutput=response
    // Free/small models often ignore the <!-- FILE: --> format. Ask once more, only to re-format.
    if(isFix&&!fixes.length&&codeBlocks.length){
      try{
        const repaired=await completeWithFallback({
          messages:[
            {role:'system',content:'You reformat code answers. Do NOT change the code. For every file that was changed, output exactly:\n<!-- FILE: relative/path/to/file.ext -->\n```\nfull file content\n```\nOutput nothing else.'},
            {role:'user',content:`Files in project:\n${scanFiles.slice(0,60).map(f=>path.basename(f)).join(', ')}\n\nAnswer to reformat:\n${response.slice(0,9000)}`}
          ],
          maxTokens:4000,temperature:0,quality:'smart',
        })
        const again=extractFixes(repaired,scanFiles)
        if(again.length){fixes=again;finalOutput=response+'\n\n_(auto-formatted for Apply)_'}
      }catch(e){console.warn('[Agent] repair pass failed:',e.message)}
    }
    metrics.record('dev',Date.now()-t0)
    return{success:true,output:finalOutput,codeBlocks,fixes,agent:'dev',ms:Date.now()-t0,
      kpiScore:{codeBlocksGenerated:codeBlocks.length,fixesReady:fixes.length}}
  }
}

// ── Review Agent (targets 90+ score) ─────────────────────────────
const reviewAgent = {
  name:'review',
  async run(task,ctx){
    const t0=Date.now()
    const stack=ctx.stack||'mern'
    const generatedCode=ctx.previousAgentResults?.dev?.codeBlocks?.join('\n\n---\n\n')
    const reviewTarget=generatedCode
      ?`## Newly Generated Code:\n${generatedCode}`
      :`## Full Project to Review:\n${ctx.projectContext||''}`

    // Stack-specific review rules
    const stackRules = stack==='dotnet' ? `
[CRITICAL] .NET SECURITY: SQL injection via raw queries, missing [Authorize] on controllers, hardcoded connection strings, missing HTTPS enforcement, CORS misconfiguration
[HIGH] .NET BUGS: async void (use async Task), missing null checks on nullable types, uncaught exceptions in controllers, wrong HTTP status codes  
[MEDIUM] .NET PERFORMANCE: N+1 EF Core queries (use .Include()), missing .AsNoTracking() on read queries, sync over async (Result/.Wait()), missing indexes
[LOW] .NET QUALITY: missing XML docs, no data annotations/FluentValidation, inconsistent naming (PascalCase for methods), magic strings` : `
[CRITICAL] SECURITY: hardcoded secrets, missing JWT auth on routes, NoSQL injection (req.body direct to DB), XSS, CORS open, no rate limiting on /auth
[HIGH] BUGS: async without try/catch, unhandled rejections, missing null checks, wrong status codes, missing await
[MEDIUM] PERFORMANCE: N+1 queries (query in loop), missing indexes, sync fs ops, no pagination on lists
[LOW] QUALITY: missing JSDoc, no input validation on POST/PUT, dead code, inconsistent error format`

    const system=`You are MERNPilot Review Agent — senior ${stack.toUpperCase()} code quality expert.
You do THOROUGH code review like a senior developer doing a real PR review.
Reference actual file names and line numbers. Be specific — not generic.

TARGET: Give QUALITY_SCORE of 90+ when code is genuinely good.
Scoring guide:
- 90-100: Production ready, proper error handling, validation, security, docs
- 75-89:  Minor issues only — missing JSDoc, small edge cases
- 60-74:  Some bugs or missing validation
- Below 60: Security issues or major bugs

${stackRules}

PROJECT:
${ctx.projectContext?.slice(0,3000)||''}

${reviewTarget.slice(0,5000)}

STRICT OUTPUT FORMAT:
QUALITY_SCORE: <0-100>
APPROVED: <yes if score>=85, no otherwise>

ISSUES:
- [CRITICAL] [Security] filename.ext:line — exact issue → exact fix
- [HIGH] [Bug] filename.ext:line — issue → fix
- [MEDIUM] [Performance] filename.ext — issue → fix
- [LOW] [Quality] filename.ext — issue → fix

CODE FIXES:
- [SEVERITY] filename.ext — description
\`\`\`
fixed code snippet
\`\`\`

SUMMARY:
<3-4 lines: what's good, what risks exist, top priority fixes>`

    const response=await completeWithFallback({
      messages:[{role:'system',content:system},{role:'user',content:'Do the full review now. Be thorough and specific.'}],
      maxTokens:3000,temperature:0.1,
    })
    const scoreMatch=response.match(/QUALITY_SCORE:\s*(\d+)/)
    const qualityScore=scoreMatch?parseInt(scoreMatch[1]):null
    const approved=/APPROVED:\s*yes/i.test(response)
    const issueLines=response.match(/- \[(CRITICAL|HIGH|MEDIUM|LOW)\][^\n]+/g)||[]
    const issues=issueLines.map(line=>({
      severity:line.match(/\[(CRITICAL|HIGH|MEDIUM|LOW)\]/)?.[1]?.toLowerCase(),
      message:line.replace(/- \[.*?\]\s*/,'')
    }))
    const scanFiles=(ctx.scanResult?.files||[]).map(f=>f.path).filter(Boolean)
    const fixes=extractFixes(response,scanFiles)
    metrics.record('review',Date.now()-t0)
    return{success:true,output:response,qualityScore,approved,issues,fixes,
      agent:'review',ms:Date.now()-t0,
      kpiScore:{qualityScore,issuesFound:issues.length,approved,fixesReady:fixes.length}}
  }
}

// ── Test Agent — REAL tester like a QA engineer ───────────────────
const testAgent = {
  name:'test',
  async run(task,ctx){
    const t0=Date.now()
    const stack=ctx.stack||'mern'
    const targetUrl=ctx.targetUrl||null
    const generatedCode=ctx.previousAgentResults?.dev?.codeBlocks?.join('\n\n')
    const testResults=[]

    // If URL provided — do LIVE HTTP testing like a real tester
    if(targetUrl){
      console.log(`[TestAgent] Live testing: ${targetUrl}`)

      // 1. Health check
      const health=await probeUrl(targetUrl)
      testResults.push({
        name:'Health Check',
        url:targetUrl, method:'GET',
        status:health.status, ms:health.ms,
        passed:health.status>=200&&health.status<400,
        response:health.body?.slice(0,300),
        error:health.error
      })

      // 2. Parse routes from project context and test each one
      const routes=[]
      if(ctx.scanResult?.files){
        ctx.scanResult.files
          .filter(f=>f.type==='route'||f.type==='controller')
          .forEach(f=>{
            f.routes?.forEach(r=>{
              if(r.path&&r.method) routes.push({path:r.path,method:r.method})
            })
          })
      }

      // Test up to 8 routes
      for(const route of routes.slice(0,8)){
        const url=`${targetUrl}${route.path.startsWith('/')?route.path:'/'+route.path}`
        const result=await probeUrl(url,route.method.toUpperCase())
        testResults.push({
          name:`${route.method.toUpperCase()} ${route.path}`,
          url, method:route.method.toUpperCase(),
          status:result.status, ms:result.ms,
          passed:result.status!==500&&result.status!==undefined,
          response:result.body?.slice(0,200),
          error:result.error
        })
      }

      // 3. Security probes
      const securityProbes=[
        {name:'SQL Injection probe',    path:'/api/users?id=1%27%20OR%201=1'},
        {name:'NoSQL Injection probe',  path:'/api/users?id[$gt]='},
        {name:'Path traversal probe',   path:'/api/files?path=../../etc/passwd'},
        {name:'Missing auth on /admin', path:'/admin'},
        {name:'Missing auth on /api/users',path:'/api/users'},
      ]
      for(const probe of securityProbes){
        const url=`${targetUrl}${probe.path}`
        const result=await probeUrl(url,'GET')
        testResults.push({
          name:probe.name, url, method:'GET',
          status:result.status, ms:result.ms,
          // Security: 401/403/404 are GOOD — 200 on sensitive routes is BAD
          passed:result.status===401||result.status===403||result.status===404||result.error==='Timeout',
          securityProbe:true,
          response:result.body?.slice(0,100),
          error:result.error
        })
      }
    }

    // Generate test code (Jest for MERN, xUnit/NUnit for .NET)
    const testFramework = stack==='dotnet' ? 'xUnit/NUnit' : 'Jest + Supertest'
    const system=`You are MERNPilot Test Agent — expert QA engineer for ${stack.toUpperCase()}.
You write tests like a real tester — not just happy path, but edge cases, security, error conditions.

Test framework: ${testFramework}

${targetUrl?`## Live Test Results Already Run:\n${JSON.stringify(testResults,null,2).slice(0,3000)}\n\nAnalyze these results and write additional automated tests based on what you found.\n`:''}

PROJECT STRUCTURE:
${ctx.projectContext?.slice(0,3000)||''}

${generatedCode?`CODE TO TEST:\n\`\`\`\n${generatedCode.slice(0,3000)}\n\`\`\``:'Write comprehensive tests for the full project.'}

WRITE TESTS FOR:
1. Happy path — normal valid requests
2. Error cases — invalid input, missing fields, wrong types
3. Auth tests — missing token, expired token, wrong role
4. Injection tests — SQL/NoSQL injection attempts
5. Edge cases — empty arrays, null values, boundary conditions
6. Performance — check response times are acceptable

OUTPUT FORMAT:
COVERAGE_ESTIMATE: <percentage>%
TESTS_WRITTEN: <count>
CRITICAL_FINDINGS: <any security/bug findings from live tests>

<!-- FILE: tests/agent-generated.test.${stack==='dotnet'?'cs':'js'} -->
\`\`\`${stack==='dotnet'?'csharp':'js'}
// complete test file
\`\`\``

    const response=await completeWithFallback({
      messages:[{role:'system',content:system},{role:'user',content:task.context}],
      maxTokens:3000,temperature:0.2,
    })

    const coverageMatch=response.match(/COVERAGE_ESTIMATE:\s*(\d+)%/)
    const coverageEstimate=coverageMatch?parseInt(coverageMatch[1]):null
    const scanFiles=(ctx.scanResult?.files||[]).map(f=>f.path).filter(Boolean)
    const fixes=extractFixes(response,scanFiles)

    // Build summary of live test results
    const liveTestSummary = testResults.length ? {
      total: testResults.length,
      passed: testResults.filter(t=>t.passed).length,
      failed: testResults.filter(t=>!t.passed).length,
      avgMs:  Math.round(testResults.reduce((a,t)=>a+(t.ms||0),0)/testResults.length),
      results: testResults,
    } : null

    metrics.record('test',Date.now()-t0)
    return{success:true,output:response,fixes,coverageEstimate,
      liveTestSummary, testResults,
      agent:'test',ms:Date.now()-t0,
      kpiScore:{coverageEstimate,fixesReady:fixes.length,
        liveTestsPassed:liveTestSummary?.passed,
        liveTestsFailed:liveTestSummary?.failed}}
  }
}

// ── DevOps Agent ──────────────────────────────────────────────────
const devOpsAgent = {
  name:'devops',
  async run(task,ctx){
    const t0=Date.now()
    const stack=ctx.stack||'mern'
    const system=`You are MERNPilot DevOps Agent — expert in CI/CD, deployment, ${stack.toUpperCase()}.
PROJECT: ${ctx.projectContext?.slice(0,2000)||''}
Action: ${task.action}
Give exact terminal commands. Include rollback steps.`
    const response=await completeWithFallback({
      messages:[{role:'system',content:system},{role:'user',content:task.context}],
      maxTokens:1500,temperature:0.3,
    })
    metrics.record('devops',Date.now()-t0)
    return{success:true,output:response,agent:'devops',ms:Date.now()-t0}
  }
}

const AGENTS={nlp:nlpAgent,dev:devAgent,review:reviewAgent,test:testAgent,devops:devOpsAgent}

// ── Feedback loop — retry until quality >= 90 ─────────────────────
const timed = async (name, ctx, fn) => {
  const emit = ctx.onProgress || (() => {})
  emit({ type: 'agent_start', agent: name })
  const t0 = Date.now()
  try {
    const r = await fn()
    emit({ type: 'agent_done', agent: name, ms: Date.now() - t0, ok: r?.success !== false, qualityScore: r?.qualityScore ?? null })
    return r
  } catch (e) { emit({ type: 'agent_done', agent: name, ms: Date.now() - t0, ok: false, error: e.message }); throw e }
}

const runWithFeedbackLoop = async(task,ctx,maxRetries=3)=>{
  let devResult,reviewResult,testResult,retries=0
  while(retries<maxRetries){
    if (retries) (ctx.onProgress||(()=>{}))({ type: 'retry', attempt: retries + 1, reason: `quality ${reviewResult?.qualityScore} < 90` })
    devResult=await timed('dev',ctx,()=>devAgent.run(task,{...ctx,previousAgentResults:{review:reviewResult}}))
    ctx.previousAgentResults={dev:devResult}
    if(task.agents.includes('review')){
      reviewResult=await timed('review',ctx,()=>reviewAgent.run(task,ctx))
      ctx.previousAgentResults.review=reviewResult
      // Retry if quality below 90 (was 75 before — now targeting 90+)
      if(reviewResult.qualityScore&&reviewResult.qualityScore<90&&retries<maxRetries-1){
        console.log(`[Orchestrator] Quality ${reviewResult.qualityScore}<90, retry ${retries+1}...`)
        retries++;continue
      }
    }
    if(task.agents.includes('test')){
      testResult=await timed('test',ctx,()=>testAgent.run(task,ctx))
      ctx.previousAgentResults.test=testResult
    }
    break
  }
  return{devResult,reviewResult,testResult,retries}
}

// ═══════════════════════════════════════════════════════════════════
//  MAIN ORCHESTRATOR
// ═══════════════════════════════════════════════════════════════════
const run = async({message,projectId,projectName,projectPath,scanResult,history,targetUrl,onProgress})=>{
  const globalStart=Date.now()
  const task=await parse(message)

  // Detect stack
  const scanFilePaths=(scanResult?.files||[]).map(f=>f.path)
  const stack=detectStack(projectPath,scanFilePaths)
  console.log(`[Orchestrator] Stack detected: ${stack}`)

  const projectContext=buildProjectContext(scanResult,projectName,projectPath,stack)
  const ctx={
    projectId,projectName,projectPath,projectContext,scanResult,
    stack, targetUrl: targetUrl||null,
    history:history||[],previousAgentResults:{}, onProgress
  }
  const emit = onProgress || (() => {})
  emit({ type: 'plan', intent: task.intent, agents: task.agents, stack })

  const agentResults={}
  for(const agentName of task.agents){
    const agent=AGENTS[agentName]
    if(!agent) continue
    try{
      const result=await timed(agentName,ctx,()=>agent.run(task,ctx))
      agentResults[agentName]=result
      ctx.previousAgentResults[agentName]=result
      if(agentName==='dev'&&task.agents.includes('review')&&task.agents.includes('test')){
        const loop=await runWithFeedbackLoop(task,ctx)
        if(loop.devResult)    agentResults.dev=loop.devResult
        if(loop.reviewResult) agentResults.review=loop.reviewResult
        if(loop.testResult)   agentResults.test=loop.testResult
        break
      }
    }catch(err){
      console.error(`[Orchestrator] ${agentName} failed:`,err.message)
      agentResults[agentName]={success:false,error:err.message,agent:agentName}
    }
  }

  metrics.successTasks++
  const totalMs=Date.now()-globalStart
  const allFixes=Object.values(agentResults).flatMap(r=>r.fixes||[]).filter(f=>f.filePath&&f.content)
  const lastAgent=task.agents[task.agents.length-1]
  const primaryOutput=agentResults[lastAgent]?.output||agentResults[task.agents[0]]?.output||'Pipeline complete.'

  // Live test summary from test agent
  const liveTestSummary=agentResults.test?.liveTestSummary||null

  return{
    task,response:primaryOutput,agentResults,pipeline:task.agents,
    fixes:allFixes, stack,
    liveTestSummary,
    performance:{totalMs,meetsKPI:totalMs<5000,
      agentTimings:Object.fromEntries(Object.entries(agentResults).map(([k,v])=>[k,v.ms||0]))},
    quality:{
      score:agentResults.review?.qualityScore||null,
      approved:agentResults.review?.approved||null,
      issues:agentResults.review?.issues||[],
      coverage:agentResults.test?.coverageEstimate||null,
    },
    metrics:metrics.summary(),
  }
}

const recordFeedback=(score)=>{metrics.addFeedback(score);console.log(`[Orchestrator] Feedback: ${score}/10`)}
module.exports={run,recordFeedback,metrics}
