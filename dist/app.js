const signupPage = document.querySelector(".signup-page");
const accountStep = document.querySelector("#account-step");
const termsStep = document.querySelector("#terms-step");
const accountTypeStep = document.querySelector("#account-type-step");
const restaurantStep = document.querySelector("#restaurant-step");
const profileSetupStep = document.querySelector("#profile-setup-step");
const signupForm = document.querySelector("#signup-form");
const completeButton = document.querySelector("#complete-signup");
const termsError = document.querySelector("#terms-error");
const accountTypeError = document.querySelector("#account-type-error");
const createGuestAccountButton = document.querySelector("#create-guest-account");
const profileNextButton = document.querySelector("#profile-next");
const allConsent = document.querySelector("#agree-all");
const consentItems = [...document.querySelectorAll(".consent-item")];
const requiredConsents = consentItems.filter((item) => item.dataset.required === "true");
const dialog = document.querySelector("#document-dialog");
const dialogTitle = document.querySelector("#document-title");
const dialogContent = document.querySelector("#document-content");
const dialogLink = document.querySelector("#document-link");

const profileElements = {
  preview: document.querySelector("#profile-preview"),
  avatarImage: document.querySelector("#avatar-image"),
  defaultAvatar: document.querySelector("#default-avatar"),
  imageAdjustments: document.querySelector("#image-adjustments"),
  zoom: document.querySelector("#avatar-zoom"),
  x: document.querySelector("#avatar-x"),
  y: document.querySelector("#avatar-y"),
  nicknameInput: document.querySelector("#guest-nickname"),
  bioInput: document.querySelector("#guest-bio"),
  nicknameCount: document.querySelector("#nickname-count"),
  bioCount: document.querySelector("#bio-count"),
  previewNickname: document.querySelector("#guest-preview-nickname"),
  previewBio: document.querySelector("#guest-preview-bio"),
  backgroundSelect: document.querySelector("#guest-background"),
  borderSelect: document.querySelector("#guest-border"),
};

const signupData = { email: "", nickname: "", password: "", profile: null, accountType: "guest" };
const defaultProfile = () => ({ nickname: "", bio: "", background: "tomato", border: "color", imageFile: null, zoom: 1, x: 0, y: 0 });
let profile = defaultProfile();
let legalDocuments=[];
let signupPending=false;
let createdSignupCredentials=null;

const signupFields = {
  email: { input: document.querySelector("#email"), error: document.querySelector("#email-error"), validate: (value) => !value.trim() ? "이메일 주소를 입력해 주세요." : /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim()) ? "" : "올바른 이메일 주소를 입력해 주세요." },
  nickname: { input: document.querySelector("#nickname"), error: document.querySelector("#nickname-error"), validate: (value) => [...value.normalize('NFC').trim()].length >= 2 && [...value.normalize('NFC').trim()].length <= 20 ? "" : "닉네임은 2~20자로 입력해 주세요." },
  password: { input: document.querySelector("#password"), error: document.querySelector("#password-error"), validate: (value) => [...value].length >= 8 && [...value].length <= 128 ? "" : "비밀번호는 8~128자로 입력해 주세요." },
};

const profileFields = {
  nickname: { input: profileElements.nicknameInput, error: document.querySelector("#guest-nickname-error"), validate: (value) => !value.trim() ? "닉네임을 입력해 주세요." : value.trim().length < 2 ? "닉네임은 2자 이상 입력해 주세요." : "" },
};

const documentSummaries = {
  terms: { title: "서비스 이용약관", href: "./terms.html", sections: [["문서 상태", "본 문서는 출시 전 법률·운영 검토를 위한 초안입니다. 서비스 운영자 정보, 시행일, 신고·분쟁 처리 기준을 확정한 뒤 정식 약관으로 교체해야 합니다."], ["검토 범위", "회원가입과 계정 관리, 손님·식당 운영자 계정, 게시물·댓글·평점, 저작권 이용허락, 팔로우·알림·비공개 메시지, 신고·삭제, 이용 제한·탈퇴, 서비스 변경과 약관 개정을 다룹니다."]] },
  collection: { title: "개인정보 수집·이용 동의", href: "./privacy.html#collection", sections: [["수집 항목", "이메일 주소, 닉네임, 비밀번호(서버에서는 복원 불가능한 해시값만 저장)를 수집합니다."], ["이용 목적과 보유 기간", "회원 식별, 계정 관리, 서비스 제공 및 보안에 이용합니다. 구체적인 보유 기간·법정 보관 항목은 실제 운영 정책과 법률 검토 후 확정해야 합니다."], ["거부 권리", "동의를 거부할 수 있으나, 필수 정보 처리에 동의하지 않으면 회원가입을 진행할 수 없습니다."]] },
};

function setFieldError(field, message) {
  field.error.textContent = message;
  field.input.setAttribute("aria-invalid", String(Boolean(message)));
}

function validateField(field, showError = true) {
  const message = field.validate(field.input.value);
  if (showError) setFieldError(field, message);
  return !message;
}

function showStep(step, historyMethod = "replaceState") {
  accountStep.hidden = step !== "account";
  termsStep.hidden = step !== "terms";
  accountTypeStep.hidden = step !== "account-type";
  profileSetupStep.hidden = step !== "profile";
  restaurantStep.hidden = step !== "restaurant";
  signupPage.classList.toggle("account-setup-active", step === "restaurant" || step === "profile");
  const hashByStep = { account: "#signup", terms: "#terms", "account-type": "#account-type", profile: "#guest-profile", restaurant: "#restaurant" };
  if (historyMethod) history[historyMethod]({ step }, "", hashByStep[step]);
}

function updateConsentState() {
  const checkedCount = consentItems.filter((item) => item.checked).length;
  allConsent.checked = checkedCount === consentItems.length;
  allConsent.indeterminate = checkedCount > 0 && checkedCount < consentItems.length;
  completeButton.disabled = !legalDocuments.length || !requiredConsents.every((item) => item.checked);
}

function updateProfilePreview() {
  profileElements.preview.dataset.background = profile.background;
  profileElements.preview.dataset.border = profile.border;
  profileElements.previewNickname.textContent = profile.nickname.trim() || "닉네임";
  profileElements.previewBio.textContent = profile.bio.trim();
  profileElements.nicknameCount.textContent = `${profile.nickname.length} / 20`;
  profileElements.bioCount.textContent = `${profile.bio.length} / 150`;
  profileElements.avatarImage.style.transform = `translate(${profile.x}%, ${profile.y}%) scale(${profile.zoom})`;
  profileNextButton.disabled = signupPending || !Object.values(profileFields).every((field) => validateField(field, false));
}

function applyProfileInputs() {
  profileElements.nicknameInput.value = profile.nickname;
  profileElements.bioInput.value = profile.bio;
  profileElements.zoom.value = profile.zoom;
  profileElements.x.value = profile.x;
  profileElements.y.value = profile.y;
  profileElements.backgroundSelect.value = profile.background;
  profileElements.borderSelect.value = profile.border;
  updateProfilePreview();
}

function updateGuestAvatar(image) {
  profile.imageFile = image?.file ?? null;
  profile.zoom = 1;
  profile.x = 0;
  profile.y = 0;
  showImage(profileElements.avatarImage, image);
  profileElements.defaultAvatar.hidden = Boolean(image);
  profileElements.imageAdjustments.hidden = !image;
  applyProfileInputs();
}

function openDocument(kind) {
  const documentInfo = documentSummaries[kind];
  if (!documentInfo) return;
  dialogTitle.textContent = documentInfo.title;
  dialogContent.replaceChildren(...documentInfo.sections.map(([heading, text]) => {
    const section = document.createElement("section");
    const title = document.createElement("h3");
    const paragraph = document.createElement("p");
    title.textContent = heading; paragraph.textContent = text; section.append(title, paragraph); return section;
  }));
  const current=legalDocuments.find(d=>d.type===(kind==='terms'?'service_terms':'personal_data_collection'));
  if(current){const notice=document.createElement('p');notice.textContent='이번 가입에 적용되는 개발용 문서 ('+current.version+'): '+current.text;dialogContent.prepend(notice);}
  dialogLink.href = documentInfo.href; dialogLink.textContent = `${documentInfo.title} 전체 보기`; dialog.showModal();
}

function consentRecords() {
  if(!legalDocuments.length||!requiredConsents.every(item=>item.checked))throw new Error('필수 약관을 확인하고 동의해 주세요.');
  return legalDocuments.map(d=>({type:d.type,version:d.version,agreed:true}));
}

async function submitGuestSignup() {
  if(signupPending)return;
  const status=document.querySelector('#profile-error');status.textContent='';
  await HannamAPI.busy(profileNextButton,async()=>{
    signupPending=true;
    try {
    const input={accountType:'guest',email:signupData.email,nickname:profile.nickname,password:signupData.password,consents:consentRecords(),
      profile:{bio:profile.bio,background:profile.background,avatarBorder:profile.border,avatarCrop:{zoom:profile.zoom,x:profile.x,y:profile.y}}};
    await finishSignup(input,profile.imageFile?[['avatar',profile.imageFile]]:[]);
    }finally{signupPending=false;}
  },status);
}
async function finishSignup(input,files) {
  if(!input.email||!input.password)throw new Error('회원정보 입력 화면에서 이메일과 비밀번호를 먼저 입력해 주세요.');
  let body=input;
  if(files.length){body=new FormData();body.append('signup',JSON.stringify(input));files.forEach(([key,file])=>body.append(key,file));}
  if(!createdSignupCredentials){
    const result=await HannamAPI.request('/auth/signups',{method:'POST',body,allowAnonymous:true});
    if(result.status!=='active')throw new Error('가입 결과를 확인할 수 없어요.');
    createdSignupCredentials={email:input.email,password:input.password};
  }
  try{await HannamAPI.request('/auth/login',{method:'POST',body:createdSignupCredentials,allowAnonymous:true});}
  catch(error){throw new Error('계정은 저장됐지만 자동 로그인에 실패했어요. 생성 버튼을 다시 누르면 로그인만 다시 시도해요. '+error.message);}
  createdSignupCredentials=null;signupData.password='';signupFields.password.input.value='';location.assign('/home');
}
document.querySelector('#restaurant-submit').addEventListener('click',()=>HannamAPI.busy(document.querySelector('#restaurant-submit'),async()=>{
  const r=restaurantProfile,files=[];
  const bind=(key,image)=>{if(!image)return undefined;files.push([key,image.file]);return key;};
  const restaurant={restaurantName:r.restaurantName,restaurantId:r.restaurantId,restaurantDescription:r.restaurantDescription,
    profileFileKey:bind('restaurantPhoto',r.restaurantProfileImage),backgroundFileKey:bind('restaurantBackground',r.restaurantBackgroundImage),
    menus:r.menus.map((m,i)=>({clientId:'menu'+i,menuName:m.menuName,menuPrice:m.menuPrice,menuDescription:m.menuDescription,imageFileKey:bind('menuPhoto'+i,m.menuImage)}))};
  await finishSignup({accountType:'operator',email:signupData.email,nickname:signupData.nickname,password:signupData.password,consents:consentRecords(),restaurant},files);
},document.querySelector('#restaurant-error')));

Object.values(signupFields).forEach((field) => {
  field.input.addEventListener("blur", () => validateField(field));
  field.input.addEventListener("input", () => { if (field.error.textContent) validateField(field); });
});
Object.entries(profileFields).forEach(([key, field]) => {
  field.input.addEventListener("blur", () => validateField(field));
  field.input.addEventListener("input", () => {
    profile[key] = field.input.value;
    if (field.error.textContent) validateField(field);
    updateProfilePreview();
  });
});
profileElements.bioInput.addEventListener("input", () => { profile.bio = profileElements.bioInput.value; updateProfilePreview(); });

signupForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const invalidField = Object.values(signupFields).find((field) => !validateField(field));
  if (invalidField) return invalidField.input.focus();
  signupData.email = signupFields.email.input.value.trim(); signupData.nickname = signupFields.nickname.input.value.trim(); signupData.password = signupFields.password.input.value;
  showStep("terms");
});
document.querySelector("#back-to-account").addEventListener("click", () => showStep(signupData.profile ? "profile" : "account"));
document.querySelector("#back-to-terms").addEventListener("click", () => showStep("terms"));
document.querySelector("#back-to-account-type").addEventListener("click", () => {
  showStep("account-type");
  createGuestAccountButton.focus();
});
document.querySelector("#choose-restaurant").addEventListener("click", () => {
  if (accountTypeStep.hidden || !requiredConsents.every((item) => item.checked)) return;
  showStep("restaurant", "pushState");
  window.scrollTo(0, 0);
  document.querySelector("#restaurant-title").focus();
});
document.querySelector("#back-from-restaurant").addEventListener("click", () => {
  showStep("account-type", "pushState");
  document.querySelector("#choose-restaurant").focus();
});
window.addEventListener("popstate", (event) => {
  if (event.state?.step === "restaurant" && requiredConsents.every((item) => item.checked)) {
    showStep("restaurant", null);
  } else if (!restaurantStep.hidden) {
    showStep("account-type", null);
    document.querySelector("#choose-restaurant").focus();
  }
});
createGuestAccountButton.addEventListener("click", () => {
  accountTypeError.textContent = "";
  if(!profile.nickname){profile.nickname=signupData.nickname;applyProfileInputs();}
  showStep("profile");
  window.scrollTo(0, 0);
  document.querySelector("#profile-setup-title").focus({ preventScroll: true });
});
profileNextButton.addEventListener("click", () => {
  const invalidField = Object.values(profileFields).find((field) => !validateField(field));
  if (invalidField) return invalidField.input.focus();
  signupData.nickname = profile.nickname.trim();
  signupData.profile = { bio: profile.bio.trim(), background: profile.background, avatarBorder: profile.border, avatarCrop: { zoom: profile.zoom, x: profile.x, y: profile.y }, hasAvatar: Boolean(profile.imageFile) };
  submitGuestSignup();
});

const clearGuestAvatar = attachImagePicker(
  document.querySelector("#guest-profile-upload"), "avatar-file", "프로필 사진", updateGuestAvatar,
  { types: ["image/jpeg", "image/png", "image/webp"], maxBytes: 5 * 1024 * 1024 },
);
[[profileElements.zoom, "zoom"], [profileElements.x, "x"], [profileElements.y, "y"]].forEach(([input, key]) => {
  input.addEventListener("input", () => {
    profile[key] = Number(input.value);
    updateProfilePreview();
  });
});
[[profileElements.backgroundSelect, "background"], [profileElements.borderSelect, "border"]].forEach(([select, key]) => {
  select.addEventListener("change", () => {
    profile[key] = select.value;
    updateProfilePreview();
  });
});
document.querySelector("#reset-profile").addEventListener("click", () => {
  profile = defaultProfile();
  setFieldError(profileFields.nickname, "");
  clearGuestAvatar();
});
allConsent.addEventListener("change", () => { consentItems.forEach((item) => { item.checked = allConsent.checked; }); updateConsentState(); });
consentItems.forEach((item) => item.addEventListener("change", updateConsentState));
document.querySelectorAll(".document-button").forEach((button) => button.addEventListener("click", () => openDocument(button.dataset.document)));
document.querySelector("#close-dialog").addEventListener("click", () => dialog.close());
completeButton.addEventListener("click", () => {
  if (!requiredConsents.every((item) => item.checked)) {
    termsError.textContent = "필수 약관에 모두 동의해 주세요.";
    return;
  }

  termsError.textContent = "";
  showStep("account-type");
});

showStep("account");
applyProfileInputs();
updateConsentState();
HannamAPI.request('/client-config',{allowAnonymous:true}).then(config=>{
  const docs=config.consents.filter(d=>d.audience==='all'&&d.required);
  if(docs.length!==2||!['service_terms','personal_data_collection'].every(type=>docs.some(d=>d.type===type&&d.text)))throw new Error('가입에 필요한 개발 약관이 준비되지 않았어요.');
  legalDocuments=docs;document.querySelector('#legal-status').textContent='개발용 약관으로 테스트합니다. 정식 서비스 약관이 아닙니다. '+docs.map(d=>d.text).join(' ');updateConsentState();
}).catch(error=>{document.querySelector('#legal-status').textContent=error.message;});
