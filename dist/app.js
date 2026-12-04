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

const signupFields = {
  email: { input: document.querySelector("#email"), error: document.querySelector("#email-error"), validate: (value) => !value.trim() ? "이메일 주소를 입력해 주세요." : /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim()) ? "" : "올바른 이메일 주소를 입력해 주세요." },
  nickname: { input: document.querySelector("#nickname"), error: document.querySelector("#nickname-error"), validate: (value) => value.trim().length >= 2 && value.trim().length <= 20 ? "" : "닉네임은 2~20자로 입력해 주세요." },
  password: { input: document.querySelector("#password"), error: document.querySelector("#password-error"), validate: (value) => value.length >= 8 ? "" : "비밀번호는 8자 이상으로 입력해 주세요." },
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
  completeButton.disabled = !requiredConsents.every((item) => item.checked);
}

function updateProfilePreview() {
  profileElements.preview.dataset.background = profile.background;
  profileElements.preview.dataset.border = profile.border;
  profileElements.previewNickname.textContent = profile.nickname.trim() || "닉네임";
  profileElements.previewBio.textContent = profile.bio.trim();
  profileElements.nicknameCount.textContent = `${profile.nickname.length} / 20`;
  profileElements.bioCount.textContent = `${profile.bio.length} / 150`;
  profileElements.avatarImage.style.transform = `translate(${profile.x}%, ${profile.y}%) scale(${profile.zoom})`;
  profileNextButton.disabled = !Object.values(profileFields).every((field) => validateField(field, false));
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
  dialogLink.href = documentInfo.href; dialogLink.textContent = `${documentInfo.title} 전체 보기`; dialog.showModal();
}

function consentRecords() {
  const now = new Date().toISOString();
  return [
    { type: "service_terms", version: "draft-2026-11", agreed: document.querySelector("#agree-terms").checked, agreedAt: now, source: "guest_signup" },
    { type: "privacy_collection", version: "draft-2026-11", agreed: document.querySelector("#agree-privacy-collection").checked, agreedAt: now, source: "guest_signup" },
  ];
}

function createGuestHomeUser(serverUser = {}) {
  return {
    accountType: "guest",
    displayName: serverUser.displayName || signupData.nickname || profile.nickname.trim(),
    profileImageUrl: serverUser.profileImageUrl || (profileElements.avatarImage.hidden ? "" : profileElements.avatarImage.src),
  };
}

function createRestaurantHomeUser(restaurant, serverUser = {}) {
  return {
    accountType: "restaurant",
    displayName: serverUser.displayName || restaurant.restaurantName.trim(),
    profileImageUrl: serverUser.profileImageUrl || restaurant.restaurantProfileImage?.url || "",
  };
}

async function submitGuestSignup() {
  const endpoint = signupPage.dataset.signupEndpoint;
  if (!endpoint) {
    window.showHomeScreen(createGuestHomeUser());
    return;
  }
  completeButton.disabled = true; completeButton.textContent = "가입 처리 중…"; termsError.textContent = "";
  const profilePayload = { nickname: signupData.nickname, bio: profile.bio.trim(), background: profile.background, avatarBorder: profile.border, avatarCrop: { zoom: profile.zoom, x: profile.x, y: profile.y } };
  try {
    let body;
    const headers = {};
    if (profile.imageFile) {
      body = new FormData();
      body.append("signup", JSON.stringify({ accountType: "guest", email: signupData.email, nickname: signupData.nickname, password: signupData.password, consents: consentRecords(), profile: profilePayload }));
      body.append("avatar", profile.imageFile);
    } else {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify({ accountType: "guest", email: signupData.email, nickname: signupData.nickname, password: signupData.password, consents: consentRecords(), profile: profilePayload });
    }
    const response = await fetch(endpoint, { method: "POST", headers, credentials: "same-origin", body });
    if (!response.ok) throw new Error("signup_failed");
    const result = await response.json();
    window.showHomeScreen(createGuestHomeUser(result.user));
  } catch {
    termsError.textContent = "가입을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.";
    updateConsentState();
  } finally {
    completeButton.textContent = "동의하고 가입하기";
  }
}

async function submitRestaurantSignup(restaurant) {
  const endpoint = signupPage.dataset.signupEndpoint;
  const createButton = document.querySelector("#restaurant-create");
  const createError = document.querySelector("#restaurant-create-error");

  if (!endpoint) {
    window.showHomeScreen(createRestaurantHomeUser(restaurant));
    return;
  }

  createButton.disabled = true;
  createButton.textContent = "계정 생성 중…";
  createError.textContent = "";

  const payload = {
    accountType: "restaurant",
    email: signupData.email,
    nickname: signupData.nickname,
    password: signupData.password,
    consents: consentRecords(),
    restaurant: {
      name: restaurant.restaurantName.trim(),
      id: restaurant.restaurantId.trim(),
      description: restaurant.restaurantDescription.trim(),
      menus: restaurant.menus.map((menu) => ({
        name: menu.menuName.trim(),
        price: menu.menuPrice,
        description: menu.menuDescription.trim(),
      })),
    },
  };

  try {
    const body = new FormData();
    body.append("signup", JSON.stringify(payload));
    if (restaurant.restaurantProfileImage?.file) body.append("restaurantProfile", restaurant.restaurantProfileImage.file);
    if (restaurant.restaurantBackgroundImage?.file) body.append("restaurantBackground", restaurant.restaurantBackgroundImage.file);
    restaurant.menus.forEach((menu, index) => {
      if (menu.menuImage?.file) body.append(`menuImage${index}`, menu.menuImage.file);
    });

    const response = await fetch(endpoint, { method: "POST", credentials: "same-origin", body });
    if (!response.ok) throw new Error("signup_failed");
    const result = await response.json();
    window.showHomeScreen(createRestaurantHomeUser(restaurant, result.user));
  } catch {
    createError.textContent = "식당 계정을 생성하지 못했습니다. 잠시 후 다시 시도해 주세요.";
  } finally {
    createButton.disabled = false;
    createButton.textContent = "식당 계정 만들기";
  }
}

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
  showStep("profile");
  window.scrollTo(0, 0);
  document.querySelector("#profile-setup-title").focus({ preventScroll: true });
});
profileNextButton.addEventListener("click", () => {
  const invalidField = Object.values(profileFields).find((field) => !validateField(field));
  if (invalidField) return invalidField.input.focus();
  signupData.nickname = profile.nickname.trim();
  signupData.profile = { bio: profile.bio.trim(), background: profile.background, avatarBorder: profile.border, avatarCrop: { zoom: profile.zoom, x: profile.x, y: profile.y }, hasAvatar: Boolean(profile.imageFile) };
  showStep("terms");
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
  // 기존 흐름은 약관 동의 후 계정 유형을 선택하고, 프로필 설정을 마친 경우에만 최종 가입을 요청합니다.
  if (!signupData.profile) {
    showStep("account-type");
    return;
  }

  submitGuestSignup();
});

window.addEventListener("restaurant-account-ready", (event) => {
  submitRestaurantSignup(event.detail);
});

showStep("account");
applyProfileInputs();
updateConsentState();
