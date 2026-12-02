import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import vm from 'node:vm'
const root='/Users/benjiamin/Documents/Codex/2026-11-24/xim-e2ee/work/react-native-chat'
const require=createRequire(root+'/package.json')
const React=require('react')
const {createRoot}=require('test-renderer')
const {transformSync}=require('@babel/core')
const file=process.argv[2]||root+'/example/features/im/calls/platform.web.tsx'
const result=transformSync(readFileSync(file,'utf8'),{filename:file,configFile:false,babelrc:false,presets:[require.resolve('@babel/preset-typescript')],plugins:[[require.resolve('babel-plugin-react-compiler'),{target:'19'}],[require.resolve('@babel/plugin-transform-react-jsx'),{runtime:'automatic'}],require.resolve('@babel/plugin-transform-modules-commonjs')]})
const exports={}
vm.runInNewContext(result.code,{exports,HTMLVideoElement:class{},require:name=>name==='livekit-client'?{Track:{Kind:{Audio:'audio'},Source:{Microphone:'microphone',ScreenShareAudio:'screen_share_audio'}}}:require(name)},{filename:file})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const renderer=createRoot()
const proto=Object.getPrototypeOf(renderer.container)
const attached=[];const detached=[];const children=[]
const original=Object.getOwnPropertyDescriptor(proto,'appendChild')
Object.defineProperty(proto,'appendChild',{configurable:true,value:function(el){children.push(el)}})
function track(id){return {id,attach(){attached.push(id);return {id,style:{},remove(){const i=children.findIndex(c=>c.id===id);if(i>=0)children.splice(i,1)}}},detach(){detached.push(id)}}}
const publication={kind:'audio',source:'microphone',trackSid:'remote-audio',track:undefined}
const participant={isLocal:false,setVolume(){}}
async function render(){await React.act(async()=>renderer.render(React.createElement(exports.MediaTrack,{publication,participant,track:publication.track})))}
try{
 await render();assert.deepEqual(attached,[])
 publication.track=track('first');await render();assert.deepEqual(attached,['first'],'A late subscription must attach without replacing the SDK publication')
 publication.track=track('replacement');await render();assert.deepEqual(attached,['first','replacement']);assert.deepEqual(detached,['first']);assert.deepEqual(children.map(c=>c.id),['replacement'])
 publication.track=undefined;await render();assert.deepEqual(detached,['first','replacement']);assert.deepEqual(children,[])
 console.log('PASS: real React Compiler output attaches, replaces and detaches the stable publication audio track')
}finally{await React.act(async()=>renderer.unmount());if(original)Object.defineProperty(proto,'appendChild',original);else delete proto.appendChild}
