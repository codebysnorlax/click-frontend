const { withProjectBuildGradle } = require('expo/config-plugins');

const GOOGLE_MAVEN_MIRROR =
  "maven { url 'https://maven-central.storage-download.googleapis.com/maven2/' }";
const JITPACK_URL = 'https://www.jitpack.io';
const DIMEZIS_GROUP = 'com.github.Dimezis';

/**
 * Patches the generated `android/build.gradle` repositories block.
 *
 * `expo-blur` depends on `com.github.Dimezis:BlurView`, which lives on JitPack.
 * Putting an `exclusiveContent` repository for `com.github.Dimezis` first prevents
 * Gradle from querying `repo.maven.apache.org` for it (avoiding HTTP 429 aborts
 * on shared cloud CI runners), while Google's Maven Central mirror precedes
 * `mavenCentral()` for upstream resilience.
 */
function injectAndroidRepositories(contents) {
  let updated = contents;

  if (!updated.includes(GOOGLE_MAVEN_MIRROR)) {
    updated = updated.replace(
      /^([ \t]*)mavenCentral\(\)/gm,
      (_match, indent) => `${indent}${GOOGLE_MAVEN_MIRROR}\n${indent}mavenCentral()`
    );
  }

  if (!updated.includes(`includeGroup '${DIMEZIS_GROUP}'`)) {
    const marker = /(allprojects\s*\{\s*repositories\s*\{\s*\r?\n)([ \t]*)/;
    if (!marker.test(updated)) {
      throw new Error(
        'withAndroidRepositories: Could not locate `allprojects { repositories {` in android/build.gradle'
      );
    }

    updated = updated.replace(marker, (_match, header, indent) => {
      const block = [
        `${indent}exclusiveContent {`,
        `${indent}  forRepository {`,
        `${indent}    maven { url '${JITPACK_URL}' }`,
        `${indent}  }`,
        `${indent}  filter {`,
        `${indent}    includeGroup '${DIMEZIS_GROUP}'`,
        `${indent}  }`,
        `${indent}}`,
      ].join('\n');
      return `${header}${block}\n${indent}`;
    });
  }

  return updated;
}

module.exports = function withAndroidRepositories(config) {
  return withProjectBuildGradle(config, (modConfig) => {
    if (modConfig.modResults.language !== 'groovy') {
      return modConfig;
    }

    modConfig.modResults.contents = injectAndroidRepositories(
      modConfig.modResults.contents
    );
    return modConfig;
  });
};
