"use strict";

const fs = require("fs");
const path = require("path");
const { IOSConfig, withDangerousMod, withXcodeProject } = require("expo/config-plugins");

const FILE = "AskT3Intent.swift";

module.exports = function withAskT3Shortcut(config) {
  return withXcodeProject(
    withDangerousMod(config, [
      "ios",
      (cfg) => {
        const projectName = IOSConfig.XcodeUtils.getHackyProjectName(cfg.modRequest.projectRoot);
        const target = path.join(cfg.modRequest.platformProjectRoot, projectName, FILE);
        fs.copyFileSync(path.join(cfg.modRequest.projectRoot, "plugins", "ios", FILE), target);
        return cfg;
      },
    ]),
    (cfg) => {
      const projectName = IOSConfig.XcodeUtils.getHackyProjectName(cfg.modRequest.projectRoot);
      IOSConfig.XcodeUtils.addBuildSourceFileToGroup({
        filepath: `${projectName}/${FILE}`,
        groupName: projectName,
        project: cfg.modResults,
      });
      return cfg;
    },
  );
};
