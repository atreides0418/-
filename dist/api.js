/* Same-origin web/API contract. No credentials or tokens are persisted. */
(() => {
  const base=document.querySelector('meta[name="api-base"]')?.content||'/api/v1';
  const root=new URL(base,location.origin);
  if(root.origin!==location.origin)throw new Error('API는 같은 출처의 경로로 설정해 주세요.');
  let writes=Promise.resolve();
  const messages={INVALID_PASSWORD:'현재 비밀번호가 일치하지 않아요.',RESTAURANT_OWNERSHIP_REQUIRED:'식당 소유자는 소유권 이전 또는 폐쇄 절차가 마련된 후 탈퇴할 수 있어요.',OFFICIAL_POSTS_BLOCK_DELETION:'작성한 식당 공식 게시물의 작성자 처리 정책이 필요해 탈퇴할 수 없어요.',AUTHENTICATION_FAILED:'이메일 또는 비밀번호를 확인해 주세요.',
    UNAUTHENTICATED:'로그인이 만료되었어요. 다시 로그인해 주세요.',FORBIDDEN:'이 계정에는 해당 작업 권한이 없어요.',
    RESTAURANT_INACTIVE:'매장 운영 승인이 완료되지 않았거나 운영이 제한된 상태예요.',
    CONSENT_VERSION_CHANGED:'약관 버전이 변경되었어요. 새로고침 후 약관을 다시 확인해 주세요.',LEGAL_DOCUMENTS_UNAVAILABLE:'가입에 필요한 약관이 준비되지 않았어요.',
    NICKNAME_UNAVAILABLE:'이미 사용 중인 닉네임이에요.',ACCOUNT_UNAVAILABLE:'이미 사용 중인 이메일, 닉네임 또는 식당 ID예요.',
    INVALID_IMAGE:'열 수 있는 정지 이미지(JPEG, PNG, WebP, 1,600만 픽셀 이하)를 선택해 주세요.',IMAGE_TOO_LARGE:'사진은 5MiB 이하로 선택해 주세요.',
    REQUEST_LIMIT_EXCEEDED:'파일 또는 요청 크기가 허용 범위를 초과했어요.',TOKEN_INVALID_OR_EXPIRED:'인증 링크가 올바르지 않거나 만료되었어요. 다시 발급받아 주세요.',
    RATE_LIMITED:'요청이 너무 많아요. 잠시 후 다시 시도해 주세요.',CSRF_INVALID:'보안 확인이 만료되었어요. 다시 시도해 주세요.',
    MENU_LIMIT_REACHED:'메뉴는 최대 20개까지 등록할 수 있어요.',INVITATION_UNAVAILABLE:'이미 처리되었거나 만료된 초대예요.',
    INVITEE_UNAVAILABLE:'활성 운영자 계정을 선택해 주세요.',MENU_NOT_FOUND:'이 매장의 메뉴를 찾을 수 없어요.',
    VALIDATION_ERROR:'입력한 값과 형식을 확인해 주세요.',NETWORK_ERROR:'서버에 연결하지 못했어요. 입력은 유지됩니다. 연결을 확인한 뒤 다시 시도해 주세요.',
    INVALID_VIDEO:'MP4(H.264/AAC), 60초 이하의 영상을 선택해 주세요. 입력 해상도·프레임 제한도 확인해 주세요.',
    VIDEO_TOO_LARGE:'영상은 파일당 50MiB 이하로 선택해 주세요.',VIDEO_PROCESSOR_UNAVAILABLE:'영상 처리 도구가 준비되지 않았어요.',
    VIDEO_PROCESSING_TIMEOUT:'영상 처리 시간이 초과되었어요. 더 짧거나 작은 영상으로 시도해 주세요.',UPLOAD_BUSY:'다른 업로드를 처리하고 있어요. 잠시 후 다시 시도해 주세요.',
    MEDIA_REQUIRED:'사진 또는 영상을 1~5개 선택해 주세요.',POST_NOT_FOUND:'게시물을 찾을 수 없거나 현재 볼 수 없어요.',RESTAURANT_REQUIRED:'게시할 활성 식당을 선택해 주세요.'};
  function errorMessage(code,fields) {
    const field=Object.keys(fields||{})[0];
    if(code==='ACCOUNT_UNAVAILABLE'&&field)return ({email:'이미 가입된 이메일 주소예요.',nickname:'이미 사용 중인 닉네임이에요.','restaurant.restaurantId':'이미 사용 중인 식당 ID예요.'})[field]||messages[code];
    if(code==='VALIDATION_ERROR'&&field)return ({email:'올바른 이메일 주소를 입력해 주세요.',nickname:'닉네임은 2~20자로 입력해 주세요.',password:'비밀번호는 8~128자로 입력해 주세요.',consents:'필수 약관에 동의해 주세요.'})[field]||messages[code];
    return messages[code]||'요청을 완료하지 못했어요. 입력을 확인하고 다시 시도해 주세요.';
  }
  async function send(path,options={}) {
    let response;
    try{response=await fetch(root.pathname.replace(/\/$/,'')+path,{...options,credentials:'same-origin',cache:'no-store'});}catch{throw Object.assign(new Error(messages.NETWORK_ERROR),{code:'NETWORK_ERROR'});}
    const result=await response.json().catch(()=>({}));
    if(!response.ok){const code=result.error?.code;const error=Object.assign(new Error(errorMessage(code,result.error?.fields)),{status:response.status,code,fields:result.error?.fields});
      if(response.status===401&&path!=='/auth/login'&&!options.allowAnonymous)window.dispatchEvent(new Event('auth-expired'));throw error;}
    return result;
  }
  function request(path,{method='GET',body,allowAnonymous=false}={}) {
    const run=async()=>{
      const headers={};
      if(!['GET','HEAD'].includes(method)){const csrf=await send('/auth/csrf');headers['X-CSRF-Token']=csrf.csrfToken;}
      if(body!==undefined&&!(body instanceof FormData)&&!(body instanceof Blob)){headers['Content-Type']='application/json';body=JSON.stringify(body);}
      if(body instanceof Blob)headers['Content-Type']=body.type;
      return send(path,{method,headers,body,allowAnonymous});
    };
    if(['GET','HEAD'].includes(method))return run();
    const task=writes.then(run,run);writes=task.catch(()=>{});return task;
  }
  async function busy(button,action,status) {
    if(button.disabled)return;button.disabled=true;const label=button.textContent;button.textContent='처리 중…';
    try{await action();}catch(e){if(status)status.textContent=e.message;else throw e;}finally{button.disabled=false;button.textContent=label;}
  }
  function upload(path,body,onProgress=()=>{}) {
    const run=async()=>{
      const {csrfToken}=await send('/auth/csrf');
      return new Promise((resolve,reject)=>{
        const xhr=new XMLHttpRequest();xhr.open('POST',root.pathname.replace(/\/$/,'')+path);xhr.withCredentials=true;xhr.timeout=180000;xhr.setRequestHeader('X-CSRF-Token',csrfToken);
        xhr.upload.onprogress=e=>onProgress(e.lengthComputable?Math.round(e.loaded/e.total*100):null);
        xhr.onerror=xhr.ontimeout=()=>reject(new Error(messages.NETWORK_ERROR));
        xhr.onload=()=>{let result;try{result=JSON.parse(xhr.responseText);}catch{result={};}
          if(xhr.status>=200&&xhr.status<300)return resolve(result);
          if(xhr.status===401)window.dispatchEvent(new Event('auth-expired'));
          reject(Object.assign(new Error(errorMessage(result.error?.code,result.error?.fields)),{status:xhr.status,code:result.error?.code}));};xhr.send(body);
      });
    };const task=writes.then(run,run);writes=task.catch(()=>{});return task;
  }
  window.HannamAPI={request,busy,upload};
})();
