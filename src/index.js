#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
const { exec, execSync } = require("child_process");
const axios = require("axios");
const tar = require("tar");
const { program } = require("commander");
const prettier = require("prettier");
const prompts = require("prompts");
const pkg = require("../package.json");

function validateNamespace(namespace) {
  // Basic validation for ClojureScript namespace
  return /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/.test(namespace);
}

program
  .name(pkg.name)
  .description(pkg.description)
  .version(pkg.version)
  .argument("<project-name>", "directory where a project will be created");

program.parse();

const [projectName] = program.args;

const templateUrl = "https://github.com/fulcrologic/fulcro-template/archive/main.tar.gz";
const templateFolderName = "fulcro-template-main";

if (!projectName) {
  program.help();
  process.exit(1);
}

async function getProjectConfig() {
  console.log(`
                                                                 
                            ░▒▒▒▒░                             
                           ▒▒▒  ░▒▒▒                           
                         ░▒▒░    ░▒▒▒▒                         
                       ░░░▒▒▒    ▒▒▒▒▒▒▒                       
                     ░░░░░░░▒▒▒▒▒▒▒▒▒▒▒▒▒░                     
                   ░░░░░░░░░░▒▒▒▒▒▒▒▒▒▒▒▒▒▒░                   
                 ░░░░░░░░░░░░░░ ▒▒▒▒▒▒▒▒▒▒▒▒▒░                 
               ░▒▒▒▒▒▒░░░░░░░     ▒▒▒▒▒▒▒▒▒▒▒▒▒                
             ░▒▒░   ▒▒▒▒░░░         ▒▒▒▒▒▒▒▒▒▒▒▒▒              
           ░░▒▒░     ▒▒▒▒             ▒▒▒▒▒▒▒▒▒▒▒▒▒            
         ░░░░▒▒▒░   ▒▒▒▒▒▒▒            ░▒▒▒▒▒▒▒▒▒▒▒▒▒          
       ░░░░░░░░▒▒▒▒▒▒▒▒▒▒▒▒▒░            ░▒▒▒▒▒▒▒▒▒▒▒▒▒        
      ░░░░░░░░░░▒▒▒▒▒▒▒▒▒▒▒▒▒▒░            ░▒▒▒▒▒▒▒▒▒▒▒▒▒      
    ░░░░░░░░░░░░░  ▒▒▒▒▒▒▒▒▒▒▒▒▒░            ▒▒▒▒▒▒▒▒▒▒▒▒▒▒    
  ░░░░░░░░░░░░░      ▒▒▒▒▒▒▒▒▒▒▒▒▒             ▒▒▒▒▒▒▒▒▒▒▒▒▒   
  ░░░░░░░░░░░░         ▒▒▒▒▒▒▒▒▒▒▒▒              ▒▒▒▒▒▒▒▒▒▒▒░  
  ░░░░░░░░░░             ▒▒▒▒▒▒▒▒▒░                ▒▒▒▒▒▒▒▒▒   
    ░░░░░░                 ▒▒▒▒▒▒                    ▒▒▒▒▒░    
                                                               
  `);

  const defaultNamespace = "app";

  const questions = [
    {
      type: "text",
      name: "namespace",
      message: "Root namespace for your project:",
      initial: defaultNamespace,
      validate: (value) => {
        if (!validateNamespace(value)) {
          return "Namespace should contain only lowercase letters, numbers, and hyphens, separated by dots (e.g., com.company.app)";
        }
        return true;
      }
    }
  ];

  const response = await prompts(questions);

  if (!response.namespace) {
    console.log("Cancelled");
    process.exit(0);
  }

  return response;
}

async function main() {
  // Check if project directory already exists
  const targetProjectPath = path.join(process.cwd(), projectName);
  if (fs.existsSync(targetProjectPath)) {
    console.error(`Error: Directory "${projectName}" already exists.`);
    process.exit(1);
  }

  const config = await getProjectConfig();
  const { namespace: projectNamespace } = config;
  const namespacePath = projectNamespace.replace(/\./g, "/");

  console.log("🚀 Creating your Fulcro app...");
  console.log("📦 Downloading template from GitHub...");

  try {
    const response = await axios.get(templateUrl, { responseType: "stream" });

    await new Promise((resolve, reject) => {
      response.data
        .pipe(tar.extract({ cwd: process.cwd() }))
        .on("end", () => {
          fs.renameSync(
            path.join(process.cwd(), templateFolderName),
            path.join(process.cwd(), projectName)
          );
          resolve();
        })
        .on("error", (err) => reject(err));
    });

    const projectPath = path.join(process.cwd(), projectName);

    // Update package.json
    const pkgjson = JSON.parse(
      fs.readFileSync(path.join(projectPath, "package.json"), "utf8")
    );
    pkgjson.name = projectName;
    fs.writeFileSync(
      path.join(projectPath, "package.json"),
      prettier.format(JSON.stringify(pkgjson), { parser: "json" })
    );

    // Update shadow-cljs.edn to use project-specific namespace
    const shadowConfig = fs.readFileSync(
      path.join(projectPath, "shadow-cljs.edn"),
      "utf8"
    );
    const updatedShadowConfig = shadowConfig
      .replace(/app\.client/g, `${projectNamespace}.client`)
      .replace(/app\.development_preload/g, `${projectNamespace}.development_preload`);
    fs.writeFileSync(
      path.join(projectPath, "shadow-cljs.edn"),
      updatedShadowConfig
    );

    // Find all ClojureScript files and update them
    try {
      const clojureFiles = execSync(
        `find src -name "*.cljs" -o -name "*.cljc" -o -name "*.clj"`,
        { cwd: projectPath, encoding: "utf8" }
      ).trim().split("\n").filter(file => file);

      clojureFiles.forEach(file => {
        const filePath = path.join(projectPath, file);
        if (fs.existsSync(filePath)) {
          let content = fs.readFileSync(filePath, "utf8");

          // Update namespace declarations and references
          content = content
            .replace(/\(ns app\./g, `(ns ${projectNamespace}.`)
            .replace(/(\s+)app\./g, `$1${projectNamespace}.`)
            .replace(/\[app\./g, `[${projectNamespace}.`)
            .replace(/:require.*?\[app\./g, (match) =>
              match.replace(/app\./g, `${projectNamespace}.`))
            .replace(/:as app\]/g, `:as ${projectNamespace.split('.').pop()}]`)
            .replace(/\(app\//g, `(${projectNamespace.split('.').pop()}/`);

          fs.writeFileSync(filePath, content);
        }
      });

      // Rename directory structure from app to namespace path
      const oldAppPath = path.join(projectPath, "src/main/app");
      const newMainPath = path.join(projectPath, "src/main", namespacePath);
      if (fs.existsSync(oldAppPath)) {
        // Create parent directories if needed
        fs.mkdirSync(path.dirname(newMainPath), { recursive: true });
        fs.renameSync(oldAppPath, newMainPath);
      }

      const oldTestAppPath = path.join(projectPath, "src/test/app");
      const newTestPath = path.join(projectPath, "src/test", namespacePath);
      if (fs.existsSync(oldTestAppPath)) {
        // Create parent directories if needed
        fs.mkdirSync(path.dirname(newTestPath), { recursive: true });
        fs.renameSync(oldTestAppPath, newTestPath);
      }

    } catch (err) {
      console.warn("Warning: Could not update ClojureScript files:", err.message);
    }


    console.log("🔧 Transforming template to use your namespace...");

    console.log();
    console.log("🎉 Success! Your Fulcro app is ready to go!");
    console.log();

    console.log("📦 Installing dependencies...");
    const pDeps = exec(`npm install`, { cwd: projectPath }, async (err) => {
      if (err) {
        console.log("❌ Error installing dependencies due to version conflicts.");

        const retryResponse = await prompts({
          type: "confirm",
          name: "retry",
          message: "Would you like to retry with --legacy-peer-deps?",
          initial: true
        });

        if (retryResponse.retry) {
          console.log("📦 Retrying with --legacy-peer-deps...");
          const legacyDeps = exec(`npm install --legacy-peer-deps`, { cwd: projectPath }, (retryErr) => {
            if (retryErr) {
              console.log("❌ Still failed. You may need to fix dependencies manually.");
            } else {
              console.log("✅ Dependencies installed successfully with legacy peer deps!");
            }
          });
          legacyDeps.stdout.pipe(process.stdout);
          legacyDeps.stderr.pipe(process.stderr);
        } else {
          console.log("⚠️  You can install dependencies later with:");
          console.log("   npm install --legacy-peer-deps");
        }
      } else {
        console.log("✅ Dependencies installed successfully!");
      }
    });
    pDeps.stdout.pipe(process.stdout);
    pDeps.stderr.pipe(process.stderr);

  } catch (err) {
    console.error("Error creating project:", err.message);
    process.exit(1);
  }
}

main().catch(console.error);