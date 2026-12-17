// Jenkins pipeline: test -> build images -> push to Artifact Registry -> (approval) -> deploy to the app VM.
// Jenkins runs on its own VM; it deploys to the app VM over internal SSH as "deploy".
// Needs: Docker + gcloud on the Jenkins VM (done), Jenkins credential "stripe-publishable-key" (Secret text).
pipeline {
  agent any

  parameters {
    booleanParam(name: 'REQUIRE_APPROVAL', defaultValue: false, description: 'Wait for a manual OK before deploying')
  }

  options {
    timestamps()
    disableConcurrentBuilds()
    buildDiscarder(logRotator(numToKeepStr: '20'))
  }

  environment {
    REGION   = 'us-central1'
    REGISTRY = 'us-central1-docker.pkg.dev/project-domain-517305/zoiko'
    APP_HOST = '10.10.0.11'
    NOTIFY   = 'akshay@zoikogroup.com,vignesh@zoikogroup.com'
    TAG      = "${env.GIT_COMMIT ? env.GIT_COMMIT.take(7) : env.BUILD_NUMBER}"
  }

  stages {
    stage('Typecheck and test') {
      steps {
        sh '''
          docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD":/app -w /app \
            node:22-bookworm-slim sh -c "npm ci --no-audit --no-fund && npm run typecheck && npm test"
        '''
      }
    }

    stage('Build images') {
      steps {
        withCredentials([string(credentialsId: 'stripe-publishable-key', variable: 'STRIPE_PK')]) {
          sh '''
            docker build -f deploy/Dockerfile.api -t $REGISTRY/api:$TAG -t $REGISTRY/api:latest .
            docker build -f deploy/Dockerfile.web \
              --build-arg NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY="$STRIPE_PK" \
              -t $REGISTRY/web:$TAG -t $REGISTRY/web:latest .
          '''
        }
      }
    }

    stage('Push images') {
      steps {
        sh '''
          docker push $REGISTRY/api:$TAG
          docker push $REGISTRY/web:$TAG
          docker push $REGISTRY/api:latest
          docker push $REGISTRY/web:latest
        '''
      }
    }

    stage('Approve deploy') {
      when { expression { params.REQUIRE_APPROVAL } }
      steps {
        input message: "Deploy ${env.TAG} to the app VM (runs DB migrations first)?", ok: 'Deploy'
      }
    }

    stage('Deploy') {
      steps {
        sh '''
          SSH="ssh -o StrictHostKeyChecking=accept-new deploy@$APP_HOST"
          scp -o StrictHostKeyChecking=accept-new deploy/docker-compose.yml deploy/Caddyfile deploy@$APP_HOST:/opt/zoiko/
          $SSH "set -e; cd /opt/zoiko
            gcloud auth configure-docker $REGION-docker.pkg.dev --quiet
            export REGISTRY=$REGISTRY TAG=$TAG
            docker compose pull
            docker compose --profile tools run --rm migrate
            docker compose up -d --remove-orphans
            docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile
            docker image prune -f"
        '''
      }
    }

    stage('Smoke test') {
      steps {
        sh '''
          ssh -o StrictHostKeyChecking=accept-new deploy@$APP_HOST "cd /opt/zoiko; export REGISTRY=$REGISTRY TAG=$TAG
            for i in 1 2 3 4 5 6; do
              if docker compose exec -T api node -e \\"fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))\\"; then echo API healthy; exit 0; fi
              sleep 10
            done
            docker compose logs --tail=50 api; exit 1"
        '''
      }
    }
  }

  post {
    always {
      sh 'docker image prune -af --filter "until=24h" || true; docker builder prune -af --filter "until=24h" || true'
    }

    success {
      script {
        try {
          emailext(
            to: env.NOTIFY,
            subject: "[Zoiko Domains] SUCCESS: deployed ${env.TAG} (build #${env.BUILD_NUMBER})",
            mimeType: 'text/plain',
            body: '''Build #${BUILD_NUMBER} of ${JOB_NAME} succeeded and was deployed to production.

Version (commit): ${ENV, var="TAG"}
Site: https://app.zoikodomains.com
Build page: ${BUILD_URL}

Changes in this build:
${CHANGES, showPaths=false}
'''
          )
        } catch (err) {
          echo "Success email could not be sent: ${err}"
        }
      }
    }

    failure {
      echo 'Deploy failed. On the app VM: cd /opt/zoiko && docker compose logs --tail=100'
      script {
        try {
          emailext(
            to: env.NOTIFY,
            subject: "[Zoiko Domains] FAILED: build #${env.BUILD_NUMBER} (${env.TAG})",
            mimeType: 'text/plain',
            attachLog: true,
            compressLog: false,
            body: '''Build #${BUILD_NUMBER} of ${JOB_NAME} FAILED.
If it failed before the Deploy stage, the previous version is still live. If it failed in Deploy or Smoke test, check the log below and the app VM.

Version (commit): ${ENV, var="TAG"}
Build page: ${BUILD_URL}
Full console log: ${BUILD_URL}console  (also attached to this email as build.log)

Changes in this build:
${CHANGES, showPaths=false}

===== ALL error lines found in the log (with 2 lines after each) =====
${BUILD_LOG_REGEX, regex="(?i)(error|failed|exception|npm ERR|exit code|no space left|denied|cannot|not found)", linesBefore=0, linesAfter=2, maxMatches=0, showTruncatedLines=false}

===== Last 300 lines of the log =====
${BUILD_LOG, maxLines=300}
'''
          )
        } catch (err) {
          echo "Failure email could not be sent: ${err}"
        }
      }
    }
  }
}
