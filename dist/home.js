const homeScreen = document.querySelector("#home-screen");
const homeProfileImage = document.querySelector("#home-profile-image");
const homeDefaultAvatar = document.querySelector("#home-default-avatar");
const homeProfileName = document.querySelector("#home-profile-name");
const categoryButtons = [...document.querySelectorAll(".category-button")];
const homeSearch = document.querySelector("#home-search");

function showHomeScreen(user) {
  if (!homeScreen || !user) return;

  const page = document.querySelector(".signup-page");

  document.querySelectorAll("#account-step, #terms-step, #account-type-step, #profile-setup-step, #restaurant-step")
    .forEach((step) => { step.hidden = true; });
  page.classList.remove("account-setup-active");
  page.classList.add("home-active");
  homeScreen.hidden = false;

  homeProfileName.textContent = user.displayName || (user.accountType === "restaurant" ? "식당 계정" : "손님 계정");
  const hasProfileImage = typeof user.profileImageUrl === "string" && user.profileImageUrl.length > 0;
  homeProfileImage.hidden = !hasProfileImage;
  homeDefaultAvatar.hidden = hasProfileImage;
  if (hasProfileImage) homeProfileImage.src = user.profileImageUrl;
  else homeProfileImage.removeAttribute("src");

  document.title = "한남게이 | 홈";
  history.replaceState({ step: "home" }, "", "#home");
  homeScreen.querySelector(".home-search input")?.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

categoryButtons.forEach((button) => {
  button.addEventListener("click", () => {
    categoryButtons.forEach((item) => {
      const selected = item === button;
      item.classList.toggle("is-selected", selected);
      item.setAttribute("aria-pressed", String(selected));
    });
  });
});

homeSearch?.addEventListener("submit", (event) => {
  event.preventDefault();
});

window.showHomeScreen = showHomeScreen;
