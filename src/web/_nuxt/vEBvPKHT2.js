import{Qn as e}from"./BB2Oxb_V.js";import{n as t,r as n}from"./Dc5-6g93.js";import{t as r}from"./CHYPrw8c2.js";var i=n({}),a=0,o=!1,s=[],c=e=>{let t=document.createElement(`span`);return t.innerText=e??``,t.innerHTML},l={async show(e){(e.important===void 0||e.important===!0)&&l.removeAll();let t=`${++a}`;if(s.push({id:t,...e}),o)return t;o=!0;let n=r();return(async()=>{for(;s.length>0;)await new Promise(e=>{let t=s.shift(),r=t.id,i=t.enableHtml?t.message:c(t.message),a=`<div class="aurora-toast hidden ${c(t.type??`primary`)} data-important="${t.important?`1`:`0`}" id="toast-id_${r}"
          style="--toast-top: ${t.top??`120rem`};">`;a+=`<div class="aurora-toast--progress"></div>`,a+=`<div class="aurora-toast--content">${i}</div>`,t.button&&(a+=`<div class="aurora-toast--button tip-${t.buttonTipType??`success`}">${c(t.button)}</div>`),a+=`</div>`;let o=new DOMParser().parseFromString(a,`text/html`).querySelector(`.aurora-toast`);n.appendChild(o);let l=null;t.button&&(l=document.querySelector(`#toast-id_${r} > .aurora-toast--button`));let u=async()=>{l.removeEventListener(`click`,u),t.onButtonClick&&(l?.classList.add(`loading`),await t.onButtonClick()),f()},d=async()=>{document.querySelector(`#toast-id_${r}`)!==null&&(t.onToastTimeout&&t.onToastTimeout(),f())},f=async()=>{o.classList.add(`out`),setTimeout(()=>{o.remove(),e(void 0)},360)};t.button&&l.addEventListener(`click`,u),setTimeout(()=>{if(o.classList.remove(`hidden`),t.duration!==0){let e=document.querySelector(`#toast-id_${r} > .aurora-toast--progress`),n=t.duration??4e3,i=t=>{e.style.setProperty(`--toast-progress`,`${t}%`),e.style.setProperty(`--toast-progress-ani-duration`,`${n*.02}ms`),setTimeout(()=>{t>100||(t>=100?d():i(t+2))},n*.02)};i(0)}},100)}),await new Promise(e=>setTimeout(e,100));o=!1})(),t},remove(e){let t=document.querySelector(`#toast-id_${e}`);if(t!==null)t.classList.add(`out`),setTimeout(()=>{t.remove()},360);else{let t=s.findIndex(t=>t.id===e);t!==-1&&s.splice(t,1)}},removeAll(){s=[],o=!1,document.querySelectorAll(`#aurora > .aurora-toast`).forEach(e=>{e.classList.add(`out`),setTimeout(()=>{e.remove()},360)})}},u=()=>{let e=document.createElement(`style`);e.textContent=`
.aurora-toast {
  position: fixed;
  top: var(--toast-top);
  left: 50%;
  width: max-content;
  max-width: 80%;
  display: inline-flex;
  flex-direction: row;
  align-items: center;
  z-index: 100000;
  border-radius: 12rem;
  min-height: 36rem;
  font-size: 14rem;
  padding: 0 14rem;
  background: rgba(var(--toast-color), 0.92);
  color: rgba(var(--aurora-text-inverse), 0.96);
  box-shadow: 0 8rem 24rem -8rem rgba(var(--toast-color), 0.64);
  animation: aurora-toast-in 360ms var(--aurora-bezier);
  will-change: transform, opacity;
  transform: translateX(-50%) translateZ(1px);
  overflow: hidden;
}

@keyframes aurora-toast-in {
  0% {
    opacity: 0;
    transform: translateX(-50%) translateZ(1px) translateY(-8rem);
    clip-path: circle(0% at 50% 0);
  }

  100% {
    opacity: 1;
    transform: translateX(-50%) translateZ(1px) translate(0);
    clip-path: circle(120% at 50% 0);
  }
}

.aurora-toast.out {
  animation: aurora-toast-out 240ms ease-in forwards;
}

@keyframes aurora-toast-out {
  0% {
    transform: translateX(-50%) translateZ(1px) scale(1);
    opacity: 1;
  }

  100% {
    transform: translateX(-50%) translateZ(1px) scale(1.1);
    opacity: 0;
  }
}

.aurora-toast.hidden {
  display: none !important;
}

.aurora-toast.primary {
  --toast-color: var(--aurora-primary);
}

.aurora-toast.success {
  --toast-color: var(--aurora-success);
}

.aurora-toast.warning {
  --toast-color: var(--aurora-warning);
}

.aurora-toast.error {
  --toast-color: var(--aurora-error);
}

.aurora-toast .aurora-toast--button {
  position: relative;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  background: rgba(var(--aurora-background), 0.16);
  height: 22rem;
  padding: 6rem;
  border-radius: 8rem;
  margin-left: 16rem;
  margin-right: -4rem;
  font-size: 12rem;
  cursor: pointer;
  transition: transform 160ms var(--aurora-bezier), background-color 160ms var(--aurora-bezier);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.aurora-toast .aurora-toast--button::after {
  content: "";
  position: absolute;
  top: -0.5rem;
  right: -1px;
  width: 6rem;
  height: 6rem;
  background: var(--toast-button-tip-color);
  border-radius: 999rem;
  pointer-events: none;
}

.aurora-toast .aurora-toast--button.tip-none {
  --toast-button-tip-color: 0, 0, 0, 0;
}

.aurora-toast .aurora-toast--button.tip-primary {
  --toast-button-tip-color: rgba(var(--aurora-primary), 1);
}

.aurora-toast .aurora-toast--button.tip-success {
  --toast-button-tip-color: rgba(var(--aurora-success), 1);
}

.aurora-toast .aurora-toast--button.tip-warning {
  --toast-button-tip-color: rgba(var(--aurora-warning), 1);
}

.aurora-toast .aurora-toast--button.tip-error {
  --toast-button-tip-color: rgba(var(--aurora-error), 1);
}

.aurora-toast .aurora-toast--button:active {
  transform: scale(0.88) !important;
}

.aurora-toast .aurora-toast--progress {
  position: absolute;
  bottom: 0;
  left: 0;
  height: 100%;
  width: var(--toast-progress);
  transition: width var(--toast-progress-ani-duration) linear;
  background: linear-gradient(to right,
      rgba(var(--aurora-background), 0.08) 66%,
      rgba(var(--aurora-background), 0.16));
  border-radius: 0 10rem 10rem 0;
}

.aurora-toast .aurora-toast--content {
  padding: 8rem 0;
}
`;let t=document.head||document.getElementsByTagName(`head`)?.[0];t?t.appendChild(e):document.body.appendChild(e)},d=e(i),f=t({states:d,actions:l,onMounted:u});export{d as n,l as r,f as t};