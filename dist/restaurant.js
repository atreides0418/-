const restaurantProfile = {
  restaurantName: "",
  restaurantProfileImage: null,
  restaurantBackgroundImage: null,
  restaurantDescription: "",
  restaurantId: "",
  menus: [],
};

function validateRestaurantId(value) {
  return value.trim() ? "" : "식당 ID를 입력해 주세요.";
}

function bindRestaurantField(fieldId, property, render, validate) {
  const input = document.getElementById(fieldId);
  const error = document.getElementById(`${fieldId}-error`);
  function showError() {
    const message = validate(input.value);
    error.textContent = message;
    input.setAttribute("aria-invalid", String(Boolean(message)));
  }
  input.addEventListener("input", () => {
    restaurantProfile[property] = input.value;
    render(input.value.trim());
    if (error?.textContent) showError();
  });
  if (validate) input.addEventListener("blur", showError);
}

function showImage(image, value) {
  image.hidden = !value;
  if (value) image.src = value.url;
  else image.removeAttribute("src");
}

function attachImagePicker(container, id, title, onChange, { types, maxBytes = Infinity } = {}) {
  container.classList.add("image-picker");
  container.innerHTML = `
    <label for="${id}">${title}</label>
    <div class="photo-picker-row">
      <span class="photo-picker-action">
        <input id="${id}" type="file" accept="${types ? types.join(",") : "image/*"}" aria-describedby="${id}-filename ${id}-error" />
        <span class="photo-picker-caption" aria-hidden="true">사진 선택</span>
      </span>
      <span id="${id}-filename" class="photo-picker-name" role="status">선택한 사진 없음</span>
    </div>
    <p id="${id}-error" class="field-error" role="status"></p>
    <div class="image-selection" hidden>
      <img alt="${title} 미리보기" />
      <button type="button" class="small-action" aria-label="${title} 삭제">사진 삭제</button>
    </div>`;
  const input = container.querySelector("input");
  const error = container.querySelector(".field-error");
  const filename = container.querySelector(".photo-picker-name");
  const caption = container.querySelector(".photo-picker-caption");
  const selection = container.querySelector(".image-selection");
  const image = selection.querySelector("img");
  let currentImage = null;
  let pendingUrl = null;

  function cancelPending() {
    if (pendingUrl) URL.revokeObjectURL(pendingUrl);
    pendingUrl = null;
  }

  function setImage(value) {
    if (currentImage) URL.revokeObjectURL(currentImage.url);
    currentImage = value;
    selection.hidden = !value;
    filename.textContent = value ? value.file.name : "선택한 사진 없음";
    filename.title = value ? value.file.name : "";
    caption.textContent = value ? "사진 변경" : "사진 선택";
    showImage(image, value);
    onChange(value);
  }

  input.addEventListener("change", async () => {
    const file = input.files[0];
    if (!file) return;
    cancelPending();
    error.textContent = "";
    input.removeAttribute("aria-invalid");

    const validType = types ? types.includes(file.type) : file.type.startsWith("image/");
    if (!validType || file.size > maxBytes) {
      input.value = "";
      input.setAttribute("aria-invalid", "true");
      error.textContent = types
        ? "JPG, PNG, WebP 형식의 5MB 이하 사진만 선택할 수 있어요."
        : "열 수 있는 이미지 파일을 선택해 주세요.";
      return;
    }

    const url = URL.createObjectURL(file);
    pendingUrl = url;
    const candidate = new Image();
    candidate.src = url;
    try {
      await candidate.decode();
      if (pendingUrl !== url) return;
      pendingUrl = null;
      setImage({ file, url });
    } catch {
      if (pendingUrl !== url) return;
      cancelPending();
      input.value = "";
      error.textContent = "열 수 있는 이미지 파일을 선택해 주세요.";
      input.setAttribute("aria-invalid", "true");
    }
  });

  function clearImage() {
    cancelPending();
    setImage(null);
    input.value = "";
    input.removeAttribute("aria-invalid");
    error.textContent = "";
  }

  selection.querySelector("button").addEventListener("click", () => {
    clearImage();
    input.focus();
  });
  return clearImage;
}

const previewName = document.getElementById("restaurant-preview-name");
const previewId = document.getElementById("restaurant-preview-id");
const previewDescription = document.getElementById("restaurant-preview-description");
const previewPhoto = document.getElementById("restaurant-preview-photo");
const previewBackground = document.getElementById("restaurant-preview-background");

bindRestaurantField("restaurant-name", "restaurantName", (name) => {
  previewName.textContent = name || "식당 이름";
}, (name) => name.trim() ? "" : "식당 이름을 입력해 주세요.");
bindRestaurantField("restaurant-description", "restaurantDescription", (description) => {
  previewDescription.textContent = description;
});
bindRestaurantField("restaurant-id", "restaurantId", (id) => {
  previewId.textContent = id ? `@${id}` : "";
}, validateRestaurantId);

attachImagePicker(document.getElementById("profile-upload"), "restaurant-photo", "식당 프로필 사진", (value) => {
  restaurantProfile.restaurantProfileImage = value;
  showImage(previewPhoto, value);
});
attachImagePicker(document.getElementById("background-upload"), "restaurant-background", "식당 페이지 배경 사진", (value) => {
  restaurantProfile.restaurantBackgroundImage = value;
  showImage(previewBackground, value);
  previewBackground.parentElement.classList.toggle("has-background", Boolean(value));
});

const menuList = document.getElementById("menu-list");
const addMenuButton = document.getElementById("add-menu");
let nextMenuId = 0;

const restaurantCreateButton = document.getElementById("restaurant-create");
const restaurantCreateError = document.getElementById("restaurant-create-error");

function validateRestaurantSetup() {
  const restaurantNameInput = document.getElementById("restaurant-name");
  const restaurantIdInput = document.getElementById("restaurant-id");
  const restaurantNameError = document.getElementById("restaurant-name-error");
  const restaurantIdError = document.getElementById("restaurant-id-error");
  const restaurantNameMessage = restaurantNameInput.value.trim() ? "" : "식당 이름을 입력해 주세요.";
  const restaurantIdMessage = validateRestaurantId(restaurantIdInput.value);

  restaurantNameError.textContent = restaurantNameMessage;
  restaurantIdError.textContent = restaurantIdMessage;
  restaurantNameInput.setAttribute("aria-invalid", String(Boolean(restaurantNameMessage)));
  restaurantIdInput.setAttribute("aria-invalid", String(Boolean(restaurantIdMessage)));

  const invalidMenuPrice = [...document.querySelectorAll('#menu-list input[type="number"]')]
    .find((input) => !input.validity.valid);
  if (invalidMenuPrice) {
    invalidMenuPrice.focus();
    return false;
  }
  if (restaurantNameMessage) {
    restaurantNameInput.focus();
    return false;
  }
  if (restaurantIdMessage) {
    restaurantIdInput.focus();
    return false;
  }
  return true;
}

restaurantCreateButton.addEventListener("click", () => {
  restaurantCreateError.textContent = "";
  if (!validateRestaurantSetup()) return;
  window.dispatchEvent(new CustomEvent("restaurant-account-ready", { detail: restaurantProfile }));
});

addMenuButton.addEventListener("click", () => {
  const id = `menu-${++nextMenuId}`;
  const menu = { menuName: "", menuImage: null, menuPrice: null, menuDescription: "" };
  restaurantProfile.menus.push(menu);

  const card = document.createElement("fieldset");
  card.className = "menu-card";
  card.innerHTML = `
    <legend>메뉴</legend>
    <div class="form-field">
      <label for="${id}-name">메뉴 이름</label>
      <input id="${id}-name" data-field="menuName" />
    </div>
    <div class="menu-upload"></div>
    <div class="form-field">
      <label for="${id}-price">메뉴 가격</label>
      <input id="${id}-price" type="number" min="0" step="any" inputmode="decimal" data-field="menuPrice" aria-describedby="${id}-price-error" />
      <p id="${id}-price-error" class="field-error" aria-live="polite"></p>
    </div>
    <div class="form-field">
      <label for="${id}-description">메뉴 설명</label>
      <textarea id="${id}-description" rows="2" data-field="menuDescription"></textarea>
    </div>
    <button type="button" class="small-action">메뉴 삭제</button>`;

  const clearImage = attachImagePicker(card.querySelector(".menu-upload"), `${id}-image`, "메뉴 사진", (value) => {
    menu.menuImage = value;
  });
  card.querySelectorAll("[data-field]").forEach((input) => {
    input.addEventListener("input", () => {
      if (input.type === "number") {
        const message = input.validity.valid ? "" : "0 이상의 숫자를 입력해 주세요.";
        input.setAttribute("aria-invalid", String(Boolean(message)));
        document.getElementById(`${id}-price-error`).textContent = message;
        menu.menuPrice = message || input.value === "" ? null : input.valueAsNumber;
      } else {
        menu[input.dataset.field] = input.value;
      }
    });
  });
  card.lastElementChild.addEventListener("click", () => {
    const nextFocus = card.nextElementSibling?.querySelector("input") ||
      card.previousElementSibling?.querySelector("input") || addMenuButton;
    clearImage();
    restaurantProfile.menus.splice(restaurantProfile.menus.indexOf(menu), 1);
    card.remove();
    nextFocus.focus();
  });
  menuList.append(card);
  card.querySelector("input").focus();
});
